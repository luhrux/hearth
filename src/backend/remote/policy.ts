import path from 'node:path';
import type { Settings } from '@shared/types';
import { isInside } from '../security/paths';

// What a phone or another computer may ask of Hearth. Everything that is not listed here is refused,
// so a new method of the engine is only reachable from outside after someone added it on purpose.
// Things that run programs, change where Hearth reads and writes, or change remote access itself stay on the PC.

const ALLOWED = new Set([
  'getSettings', 'repairedSettings', 'inProgramFolder', 'updateSettings', 'appearance', 'assetData',
  'listConversations', 'findMessages', 'branchConversation', 'exportConversation', 'exportAll', 'importConversations',
  'openConversation', 'createConversation', 'updateConversation', 'deleteConversation', 'deleteArchived',
  'sendMessage', 'stop', 'pause', 'resume', 'regenerate', 'editMessage', 'compact',
  'answerPermission', 'answerQuestions', 'revertChange', 'messagePicture', 'changeDiff', 'stopProcess', 'storage',
  'testMedia', 'picturesStatus', 'installPictures', 'cancelPictures', 'removePictures', 'tryPictures',
  'transcribe', 'speechStatus', 'installSpeech', 'cancelSpeech', 'removeSpeech',
  'listProjects', 'saveProject', 'projectPage', 'updateProjectIndex', 'deleteProject', 'listMemories', 'saveMemory', 'deleteMemory',
  'runtimeStatus', 'startRuntime', 'restartRuntime', 'updateStatus',
  'hardware', 'hardwareReport', 'recommendations', 'useModel', 'listModels', 'modelDetails',
  'benchmarks', 'deleteBenchmark', 'benchmarkSeconds', 'startBenchmark', 'cancelBenchmark', 'pullModel', 'cancelPull', 'deleteModel', 'preload', 'unloadModel', 'testModel',
  'listMcp', 'reconnectMcp', 'listCustomTools', 'listSchedules', 'deleteSchedule', 'listTools', 'listLogs',
  'serverStatus',
]);
/** Why some methods are not offered, for a clear message instead of "not allowed". */
const ONLY_HERE: Record<string, string> = {
  saveMcp: 'Tool servers', deleteMcp: 'Tool servers', approveMcpTool: 'Tool servers', saveCustomTool: 'Own tools', deleteCustomTool: 'Own tools',
  installRuntime: 'Installing the AI runtime', cancelInstall: 'Installing the AI runtime', checkUpdate: 'Updates', downloadUpdate: 'Updates', cancelUpdate: 'Updates',
  clearStorage: 'Clearing storage', clearActivityLog: 'The activity log', saveAppearance: 'The appearance', addAsset: 'The appearance', removeAsset: 'The appearance',
  remoteStatus: 'Remote access', updateRemote: 'Remote access', setRemotePassword: 'Remote access', revokeDevice: 'Remote access', remoteDiagnose: 'Remote access',
};
/** Settings a remote device may change. Folders, programs, addresses and tool rules are left out. */
export const REMOTE_SETTINGS = new Set<keyof Settings>([
  'model', 'numCtx', 'temperature', 'topP', 'topK', 'maxOutput', 'thinking', 'contextBudget', 'maxSteps', 'maxMinutes',
  'instructions', 'memoryEnabled', 'userName', 'keepAliveMin', 'mode', 'notifyDone', 'hiddenIdeas', 'startWith', 'voice', 'voiceRate', 'preloadModel',
]);

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const FULL = 'Full autonomy can only be chosen on the PC itself.';

/**
 * Checks one request from a remote device. Returns an error text, or null when it may run.
 * `uploads` is the folder where this device's uploaded files are kept; it is the only place files may come from.
 */
export function check(method: string, args: unknown, uploads: string): string | null {
  if (typeof method !== 'string' || (!ALLOWED.has(method) && !Object.hasOwn(ONLY_HERE, method))) return 'Unknown request.';
  if (ONLY_HERE[method]) return `${ONLY_HERE[method]} can only be changed on the PC itself.`;
  if (!Array.isArray(args) || args.length > 6) return 'Unknown request.';
  const a = args as unknown[];
  switch (method) {
    case 'updateSettings': {
      if (!plain(a[0])) return 'Unknown request.';
      const bad = Object.keys(a[0]).filter((k) => !REMOTE_SETTINGS.has(k as keyof Settings));
      if (bad.length) return `These settings can only be changed on the PC itself: ${bad.join(', ')}.`;
      if (a[0].mode === 'full') return FULL; return null;
    }
    case 'createConversation': return plain(a[0]) && a[0].mode === 'full' ? FULL : null;
    case 'updateConversation': return plain(a[1]) && a[1].mode === 'full' ? FULL : null;
    case 'saveProject': return plain(a[0]) && plain(a[0].settings) && (a[0].settings as Record<string, unknown>).mode === 'full' ? FULL : plain(a[0]) && plain(a[0].settings) && (a[0].settings as Record<string, unknown>).toolRules !== undefined ? 'Tool rules can only be changed on the PC itself.' : null;
    case 'sendMessage': {
      const files = a[2] ?? [];
      if (!Array.isArray(files) || files.length > 20) return 'Unknown request.';
      for (const f of files) if (typeof f !== 'string' || !path.isAbsolute(f) || !isInside(path.resolve(f), uploads)) return 'Files from a phone have to be uploaded first.';
      return null;
    }
    default: return null;
  }
}
