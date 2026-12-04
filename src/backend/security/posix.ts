import fs from 'node:fs';
import path from 'node:path';
import type { Risk } from '@shared/types';
import { parseBash } from './bash';
import { expand, isInside, isSystemPath, realPath } from './paths';
import { base, DEV, devRules, INLINE_RISK, own, READ_SUB, set, verdict, type CommandContext, type CommandFacts, type Verdict } from './rules';

// The rules for Linux and macOS. They follow the same idea as those for PowerShell in commands.ts.
const READ = set(`ls dir cat head tail wc grep egrep fgrep zgrep rg ag find fd tree stat file du df pwd echo printf cd pushd popd sort uniq cut tr awk gawk mawk sed jq yq less more diff cmp comm which whereis type whoami id groups uname hostname uptime free ps pgrep top htop lscpu lsblk lspci lsusb lsmod
  printenv basename dirname realpath readlink test [ [[ true false : seq sleep md5sum sha1sum sha256sum sha512sum shasum cksum base64 xxd hexdump od strings column nl tac rev paste join fold fmt expand unexpand nproc getconf locale tput clear wait jobs exit return break continue set shopt export unset read local declare typeset readonly let umask ulimit shift
  nvidia-smi rocm-smi vulkaninfo ss netstat lsof ping dig nslookup host traceroute arch sw_vers date cal bc dc expr tty stty history numfmt shuf look locate ldd nm objdump readelf pkg-config mapfile getopts trap command`);
const WRITE = set('mkdir touch cp mv ln tee chmod split csplit patch diff3 zip unzip gzip gunzip bzip2 bunzip2 xz unxz zstd unzstd 7za mktemp install dos2unix unix2dos disown xdg-open open rename rsync wget curl sponge convert desktop-file-validate');
const BLOCKED = /^(mkfs(\..+)?|fdisk|sfdisk|cfdisk|gdisk|sgdisk|parted|wipefs|blkdiscard|cryptsetup|lvremove|vgremove|pvremove|mdadm|hdparm|grub-install|grub2-install|efibootmgr|mkswap|diskutil|csrutil|nvram)$/;
const PRIVILEGED = set(`sudo su doas pkexec run0 service init telinit shutdown reboot poweroff halt mount umount useradd adduser userdel deluser usermod groupadd groupdel passwd chpasswd chsh visudo crontab at batch iptables ip6tables nft ufw firewall-cmd sysctl modprobe insmod rmmod chown chgrp chroot nsenter unshare setcap setfacl setenforce
  hostnamectl timedatectl localectl loginctl update-alternatives update-grub grub-mkconfig dracut mkinitcpio update-initramfs kexec aa-disable aa-complain apparmor_parser swapon swapoff launchctl defaults scutil spctl security busctl dbus-send gdbus gsettings dconf systemd-run`);
const INSTALLERS: Record<string, RegExp> = {
  apt: /^(list|search|show|policy|--version)/, 'apt-get': /^(--version|changelog)/, 'apt-cache': /./, dpkg: /^(-l|-L|-s|-S|--list|--status|--search|--listfiles|--version)/, dpkg_query: /./, 'dpkg-query': /./, dnf: /^(list|search|info|repolist|--version)/, yum: /^(list|search|info)/, rpm: /^(-q\w*|--query|--version)/, zypper: /^(search|se|info|if|lr)/,
  pacman: /^-(Q|Ss|Si)/, yay: /^-(Q|Ss|Si)/, paru: /^-(Q|Ss|Si)/, apk: /^(info|search|list)/, emerge: /^(-s|--search|-p|--pretend)/, snap: /^(list|find|info|version)/, flatpak: /^(list|search|info|--version)/, brew: /^(list|search|info|--version|--prefix)/, nix: /^(search|--version)/, 'nix-env': /^-q/, 'xbps-install': /^$/, eopkg: /^(search|info)/, port: /^(search|info|list)/,
};
const SHELLS = set('bash sh zsh dash ash ksh fish csh tcsh busybox');
const REMOTE = set('ssh scp sftp ftp telnet nc ncat netcat socat rclone mosh');
const DISPOSABLE = set('node_modules __pycache__ .pytest_cache .mypy_cache .ruff_cache .next .vite .turbo coverage .parcel-cache');
/** Programs that start another program with the rest of their arguments. The number says how many plain arguments come before it. */
const WRAPPERS: Record<string, { skip: number; value: RegExp }> = {
  env: { skip: 0, value: /^(-u|--unset|-C|--chdir)$/ }, nohup: { skip: 0, value: /^$/ }, command: { skip: 0, value: /^$/ }, builtin: { skip: 0, value: /^$/ }, exec: { skip: 0, value: /^-a$/ }, time: { skip: 0, value: /^(-f|-o)$/ }, nice: { skip: 0, value: /^(-n|--adjustment)$/ }, ionice: { skip: 0, value: /^-[cnp]$/ }, setsid: { skip: 0, value: /^$/ }, stdbuf: { skip: 0, value: /^-[ioe]$/ },
  timeout: { skip: 1, value: /^(-s|-k|--signal|--kill-after)$/ }, xargs: { skip: 0, value: /^(-[IiEeLlnPsda]|--(max-args|max-procs|replace|delimiter|arg-file))$/ }, parallel: { skip: 0, value: /^-[jIn]$/ }, watch: { skip: 0, value: /^-n$/ }, 'xvfb-run': { skip: 0, value: /^(-s|-n|-w)$/ }, strace: { skip: 0, value: /^-[eopsu]$/ },
};
const HOOKS = /^env:(GIT_\w*(COMMAND|EDITOR|PAGER|ASKPASS|PROXY)\w*|EDITOR|VISUAL|PAGER|BROWSER|BASH_ENV|ENV|PROMPT_COMMAND|LD_PRELOAD|LD_LIBRARY_PATH|LD_AUDIT|DYLD_\w+|PYTHONSTARTUP|NODE_OPTIONS|PERL5OPT|PERL5LIB|RUBYOPT|JAVA_TOOL_OPTIONS|IFS)$/;
const HARMLESS_DEVICE = /^\/dev\/(null|zero|urandom|random|stdin|stdout|stderr|tty|fd\/\d+)$/; const FACTS = /^(\/proc\/(cpuinfo|meminfo|version|uptime|loadavg|stat|driver\/nvidia(\/.*)?)|\/etc\/(os-release|lsb-release|hostname|timezone)|\/sys\/class\/(drm|thermal|hwmon|power_supply)(\/.*)?)$/;
const RAW_DISK = /^\/dev\/(sd|hd|vd|xvd|nvme|mmcblk|disk|mapper|dm-|md\d|loop)/;
/** Options that make a harmless program start another one. */
const STARTS: Record<string, RegExp> = { tar: /--(checkpoint-action|to-command|use-compress-program|rsh-command|info-script)|(^|\s)-[a-zA-Z]*[IF](\s|$)/, sort: /--compress-program/, split: /--filter/, rsync: /(^|\s)(-[a-zA-Z]*e|--rsh|--rsync-path)(\s|=|$)/, zip: /-TT|--unzip-command/, mapfile: /(^|\s)-C/, perl: /\b(system|exec|qx|popen)\b|`/, ruby: /\b(system|exec|spawn|popen)\b|`|%x/, php: /\b(system|exec|passthru|popen|proc_open)\b|`/, lua: /os\.execute|io\.popen/ };
const DYNAMIC = /[$`*?[\]{}]/; const UNKNOWN_ARG = '$(something that is only known at run time)';

/** Only what starts with a folder that exists is a path. "/api/items" in a program or a pattern is not. */
function existing(s: string) {
  const first = /^\/+([^/\s]+)/.exec(s)?.[1]; if (!first) return false; const fixed = /^[^*?[{$`]*/.exec(first)![0];
  if (fixed === first) return fs.existsSync(`/${first}`); try { return fs.readdirSync('/').some((n) => n.startsWith(fixed)); } catch { return true; }
}
const looksLikePath = (s: string) => /^(~([/\w-]|$)|\.\.(\/|$)|\$\{?(HOME|TMPDIR|XDG_\w+|OLDPWD)\b)/.test(s) || /\/\.\.(\/|$)/.test(s) || existing(s) || /^\/+$/.test(s);

export function classifyPosix(raw: string, f: CommandFacts, ctx: CommandContext): Verdict {
  const found: { risk: Risk; reason: string; rule: string | null }[] = [];
  const add = (risk: Risk, reason: string, rule: string | null = null) => { if (!found.some((x) => x.reason === reason)) found.push({ risk, reason, rule }); };
  const full = (p: string) => realPath(path.resolve(ctx.workspace, expand(p))); const within = (p: string) => ctx.roots.some((root) => isInside(p, realPath(root)) || isInside(p, path.resolve(root)));
  // Another user's home folder (~name) or a variable nobody knows is never inside.
  const inRoots = (p: string) => !/^([~$`])/.test(expand(p)) && within(full(p));
  let readOnly = f.redirects.every((r) => /^\/dev\/(null|stdout|stderr)$/.test(r));
  own(raw, f, ctx, add);
  if (f.errors.length) { add('ask', `Hearth cannot fully read this command: ${f.errors[0]}.`); readOnly = false; }
  if (/:\s*\(\)\s*\{\s*:\s*\|\s*:/.test(raw)) add('blocked', 'It starts copies of itself until the computer stops answering.');
  if (f.redirects.some((r) => RAW_DISK.test(r))) add('blocked', 'Writing directly to a drive would destroy everything on it.');
  if (f.members.some((m) => m === 'env:PATH')) readOnly = false;
  for (const m of f.members) if (HOOKS.test(m)) { add('ask', `It sets ${m.slice(4)}, which decides what other programs start.`); readOnly = false; }

  const commands = [...f.commands]; const strings = [...f.strings];
  for (let n = 0; n < commands.length && n < 500; n++) {
    const c = commands[n]; if (c.dynamic) { add('ask', 'It runs a command whose name is only known at run time.'); readOnly = false; continue; }
    const isPath = c.name.includes('/'); const name = path.posix.basename(c.name).toLowerCase(); const bare = base(name); const args = c.args.join(' '); const has = (re: RegExp) => re.test(args);
    const tool = bare.replace(/^(python|pip)3?\.[\d.]+$/, '$13'); const devTool = DEV.has(tool) || !!READ_SUB[bare]; const looks = !!READ_SUB[bare]?.test(args);

    if (isPath) {
      const named = path.resolve(ctx.workspace, expand(c.name)); const mine = !/^[~$`]/.test(expand(c.name)) && (within(named) || inRoots(c.name));
      if (ctx.downloads.has(name)) add('danger', `It runs "${c.name}", which was downloaded during this conversation.`);
      // A program of the project itself, such as .venv/bin/python or ./gradlew.
      if (mine) { readOnly = false; devRules(raw, c, tool, ctx, add); continue; }
      if (!['/usr', '/bin', '/sbin', '/opt', '/snap', '/nix/store'].some((d) => isInside(full(c.name), d))) { readOnly = false; add('ask', `It runs a program outside the workspace: ${c.name}`, `cmd:${c.name}`); }
    }
    if (STARTS[tool]?.test(args)) { readOnly = false; add('ask', `This option of "${c.name}" can start other programs.`); }
    if (/^(cp|mv|tee|dd|install|shred|rsync)$/.test(name) && (/^(tee|dd|shred)$/.test(name) ? c.args : c.args.filter((a) => !a.startsWith('-')).slice(-1)).some((a) => RAW_DISK.test(a.replace(/^of=/, ''))) && !(name === 'dd' && !has(/\bof=\/dev/))) { add('blocked', 'Writing directly to a drive would destroy everything on it.'); continue; }
    if (name === 'cd' && !c.args.some((a) => !/^-[LPe]$/.test(a))) add('ask', 'It goes to your home folder, outside the workspace.');
    if (/^(gsettings|dconf)$/.test(name) && has(/^(get|list|read|range|describe)/)) continue;

    const wrap = WRAPPERS[name];
    if (wrap && !(name === 'command' && /^-[vV]/.test(c.args[0] ?? ''))) {
      let k = 0; let skip = wrap.skip;
      for (; k < c.args.length; k++) { const a = c.args[k]; if (name === 'env' && /^(-S|--split-string)/.test(a)) { add('ask', 'It runs a command that is put together from text.'); readOnly = false; } if (a.startsWith('-') && a !== '-') { if (wrap.value.test(a)) k++; continue; } if (name === 'env' && /^[A-Za-z_]\w*=/.test(a)) { if (HOOKS.test(`env:${a.split('=')[0]}`)) add('ask', `It sets ${a.split('=')[0]}, which decides what other programs start.`); continue; } if (skip-- > 0) continue; break; }
      const inner = c.args.slice(k); if (inner.length) commands.push({ name: inner[0], args: [...inner.slice(1), ...(name === 'xargs' || name === 'parallel' ? [UNKNOWN_ARG] : [])], dynamic: /[$`*?]/.test(inner[0]), ...(c.stdin === undefined ? {} : { stdin: c.stdin }) });
      continue;
    }
    if (SHELLS.has(name)) {
      const at = c.args.findIndex((a) => /^-[a-z]*c$/.test(a)); const script = at < 0 ? c.args.find((a) => !/^[-+]/.test(a)) : undefined;
      if (at >= 0 && c.args[at + 1] !== undefined) {
        const text = c.args[at + 1]; if (/[$`]/.test(text)) { add('ask', `It runs text through "${c.name}", and not all of it is known before.`); readOnly = false; }
        const inner = parseBash(text); if (inner.errors.length) { add('ask', `Hearth cannot fully read what it runs through "${c.name}".`); readOnly = false; } commands.push(...inner.commands); strings.push(...inner.strings, ...inner.redirects); if (inner.redirects.some((r) => RAW_DISK.test(r))) add('blocked', 'Writing directly to a drive would destroy everything on it.'); if (inner.redirects.some((r) => !HARMLESS_DEVICE.test(r)) || inner.members.some((m) => m === 'env:PATH')) readOnly = false; if (inner.members.some((m) => HOOKS.test(m))) { readOnly = false; add('ask', 'It sets a variable that decides what other programs start.'); }
      } else if (has(/^(--version|-n\b)/)) continue;
      else if (script === undefined) { readOnly = false; add(c.stdin === undefined && f.commands.length > 1 ? 'danger' : 'ask', 'It sends text into a shell, which runs it as commands.'); if (c.stdin) { const inner = parseBash(c.stdin); commands.push(...inner.commands); strings.push(...inner.strings, ...inner.redirects); } }
      else { readOnly = false; if (ctx.downloads.has(path.posix.basename(script).toLowerCase())) add('danger', `It runs "${script}", which was downloaded during this conversation.`); else if (DYNAMIC.test(script)) add('ask', 'It runs a script whose name is only known at run time.'); else if (!inRoots(script)) add('ask', `It runs a script outside the workspace: ${script}`); }
      continue;
    }

    let look = READ.has(name) || looks || !!INSTALLERS[name]?.test(args);
    if (BLOCKED.test(name) || (name === 'dd' && has(/\bof=\/dev\/(?!null|stdout)/))) { add('blocked', `"${c.name}" can destroy data or stop the computer from starting, so it is never run.`); continue; }
    if (name === 'systemctl' || name === 'journalctl') { if (name === 'systemctl' && !has(/^(--user\s+|--no-pager\s+)*(status|list-|show|is-|cat|--version)/)) { readOnly = false; add('danger', 'It starts, stops or changes services of this computer.'); } else if (name === 'journalctl' && has(/--(vacuum|rotate|flush)/)) { readOnly = false; add('danger', 'It deletes logs of this computer.'); } continue; }
    if (PRIVILEGED.has(name)) { readOnly = false; add('danger', `"${c.name}" changes the system itself or runs with higher rights.`); if (/^(sudo|doas|pkexec|run0)$/.test(name)) { const k = c.args.findIndex((a) => !a.startsWith('-')); if (k >= 0) commands.push({ name: c.args[k], args: c.args.slice(k + 1), dynamic: DYNAMIC.test(c.args[k]) }); } continue; }
    if (/^(rm|rmdir|unlink|shred|trash|trash-put|gio)$/.test(name)) {
      if (name === 'gio' && !has(/^trash\b/)) { readOnly = false; if (!has(/^(info|list|cat|tree)\b/)) add('ask', '"gio" opens, moves or changes files.'); continue; }
      readOnly = false; const targets = c.args.filter((a, k) => !/^-/.test(a) && !(name === 'gio' && k === 0)).map((t) => t.replace(/\/+$/, '') || '/');
      const huge = targets.filter((t) => { const p = full(t.replace(/\/\*$/, '') || '/'); return (!/[$`]/.test(expand(t)) && !t.replace(/\/\*$/, '').match(/[*?[{]/)) && (p === '/' || p === realPath(expand('~')) || p === path.dirname(realPath(expand('~'))) || isSystemPath(p)); }); if (huge.length) { add('blocked', `Deleting ${huge.join(', ')} would destroy this computer or all of your files.`); continue; }
      const harmless = targets.length > 0 && targets.every((t) => !DYNAMIC.test(t) && inRoots(t) && (name === 'rmdir' || DISPOSABLE.has(path.posix.basename(t).toLowerCase()) || ctx.created.has(full(t)))); if (!harmless) add('danger', `It permanently deletes: ${targets.map((t) => (t === UNKNOWN_ARG ? 'items from a pipeline' : t)).join(', ') || 'items from a pipeline'}`); continue;
    }
    if (name === 'truncate') { readOnly = false; add('danger', '"truncate" erases content.'); continue; }
    if (name === 'dd') { readOnly = false; add('ask', '"dd" writes raw data.'); continue; }
    if (name === 'eval') { readOnly = false; add('danger', 'It runs text as a command, which hides what will really happen.'); continue; }
    if (name === 'source' || name === '.') { readOnly = false; const p = c.args[0] ?? ''; if (DYNAMIC.test(p) || !inRoots(p)) add('ask', `It runs a script outside the workspace: ${p}`); else if (ctx.downloads.has(path.posix.basename(p).toLowerCase())) add('danger', `It runs "${p}", which was downloaded during this conversation.`); continue; }
    if (name === 'alias' || name === 'enable' || name === 'hash') { readOnly = false; add('ask', 'It changes what a command name means.'); continue; }
    if (name === 'trap' && c.args.length > 1) { const inner = parseBash(c.args[0]); commands.push(...inner.commands); strings.push(...inner.strings); if (inner.errors.length || /[$`]/.test(c.args[0])) { readOnly = false; add('ask', 'It runs text as a command when it ends.'); } continue; }
    if (/^(kill|pkill|killall|xkill|skill)$/.test(name)) { readOnly = false; if (!has(/^-l\b/)) add('ask', 'It closes a running program, and unsaved work in that program is lost.'); continue; }
    if (INSTALLERS[name]) { if (!look) { readOnly = false; add('danger', `"${c.name}" installs or removes software on this computer.`); } continue; }
    if (REMOTE.has(name) || (name === 'rsync' && has(/(^|\s)[\w.@-]+::?[^\s]/))) { readOnly = false; add('danger', `"${c.name}" connects to another computer and can send files or commands there.`); continue; }
    if (name === 'rsync' && has(/--(delete|remove-source)/)) add('danger', 'This rsync option deletes files.');
    if (name === 'find' || name === 'fd') {
      if (has(/(^|\s)-delete(\s|$)/)) { look = false; add('danger', 'It permanently deletes every file it finds.'); } if (has(/(^|\s)-f(print|ls)/)) look = false;
      c.args.forEach((a, k) => { if (!/^(-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(a)) return; const rest = c.args.slice(k + 1); const end = rest.findIndex((x) => x === ';' || x === '+'); const inner = end < 0 ? rest : rest.slice(0, end); if (inner.length) commands.push({ name: inner[0], args: [...inner.slice(1).filter((x) => x !== '{}'), UNKNOWN_ARG], dynamic: DYNAMIC.test(inner[0]) }); });
    }
    if (name === 'sed') { if (has(/(^|\s)(-[a-zA-Z]*i|--in-place)/)) look = false; if (c.args.some((a) => { const t = a.replace(/^(-[a-zA-Z]*e|--expression=)/, ''); return /(^|[;{}\n\d$/!])\s*[ewWrR](\s+\S|$)|(^|[;{}\n\s\d/])s(?<d>[^\w\s\\])(?:\\.|(?!\k<d>).)*\k<d>(?:\\.|(?!\k<d>).)*\k<d>[gpimMI\d]*[ew]/.test(t) && t !== ''; }) || has(/(^|\s)(-f|--file)/)) { look = false; add('ask', 'This sed script can run commands or write other files.'); } }
    if (/^(awk|gawk|mawk)$/.test(name) && (has(/system\s*\(|getline|[^|]\|[^|]|(^|\s)-[fie]\b|@load/) || c.args.some((a) => /print[^;}]*>/.test(a)))) { look = false; add('ask', 'This awk program can run commands or write files.'); }
    if (/^(sort|uniq|tree|shuf|base64|xxd|jq|yq)$/.test(name) && has(/(^|\s)(-[a-zA-Z]*[oi]|--output|--in-place|--inplace)(\s|=|$)/)) look = false;
    if (/^(hostname|date|stty|ulimit)$/.test(name) && has(/(^|\s)(-s|--set|-F)\b/) && name !== 'ulimit') { look = false; add('danger', 'It changes settings of this computer.'); }
    if (name === 'xdg-open' || name === 'open') { look = false; const t = c.args.find((a) => !a.startsWith('-')) ?? ''; if (/^[a-z][a-z0-9+.-]*:/i.test(t) ? !/^(https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)|file:)/i.test(t) : !/\.(html?|txt|md|pdf|png|jpe?g|gif|svg|webp|csv|json|log|mp[34]|wav|ogg|docx|xlsx|pptx)$/i.test(t) && t !== '.') add('ask', `It opens ${t} in another program.`); }
    if (name === 'ip') { look = !has(/\b(add|del|delete|set|flush|change|replace)\b/); if (!look) add('danger', 'It changes the network of this computer.'); }
    if (name === 'chmod' && has(/(^|\s)(-R|--recursive|[0-7]?777|[ugoa]*\+[rwx]*s)/)) add('ask', '"chmod" changes the rights of many files or opens them to everybody.');
    if (!look) readOnly = false;

    devRules(raw, c, tool, ctx, add);
    if (/^(python3?|node|ruby|php|perl|lua|deno|bun)$/.test(tool) && c.stdin && (INLINE_RISK.test(c.stdin) || STARTS[tool]?.test(c.stdin))) add('ask', 'Its inline code deletes files or starts other programs.');
    if (c.stdin && /^(python|node|ruby|php|perl|lua)/.test(bare)) strings.push(...[...c.stdin.matchAll(/["'`]([^"'`\n]{1,300})["'`]/g)].map((m) => m[1]));
    if (!look && !READ.has(name) && !WRITE.has(name) && !devTool && !/^(ip|gio|perl|gdb|lldb|gfortran|ar|ld|as|strip|autoconf|automake|meson|bazel|just|task|clang-format|clang-tidy|shellcheck|shfmt|hugo|jekyll|zig|swift|swiftc|kotlinc|scala|ghc|stack|cabal|elixir|mix|erl|julia|R|rscript|nvm|fnm|volta|rustup|xvfb-run|python3\.\d+)$/i.test(name)) add('ask', `"${c.name}" is not on the list of known developer tools.`, `cmd:${name}`);
  }
  for (const c of commands) for (const a of c.args) if (ctx.downloads.has(path.posix.basename(a).toLowerCase()) && (/\.(sh|py|js|mjs|rb|pl|jar|run|appimage)$/i.test(a) && /^(node|python3?|java|perl|ruby)$/.test(base(c.name)))) add('danger', `It runs "${a}", which was downloaded during this conversation.`);

  // --output=/etc/x and -I/usr/include hold a path as well.
  const all = [...strings, ...f.redirects, ...commands.flatMap((c) => c.args)].filter((s) => s.length < 400).flatMap((s) => { const v = /^-{0,2}[\w-]+=(.+)$/.exec(s)?.[1] ?? /^-[A-Za-z]([/~].*)$/.exec(s)?.[1]; return v ? [s, v] : [s]; });
  const mentioned = [...new Set(all)].filter((s) => !HARMLESS_DEVICE.test(s) && !(readOnly && FACTS.test(s)));
  return verdict({ f: { ...f, commands }, ctx, found, add, readOnly, mentioned, looksLikePath, inRoots });
}
