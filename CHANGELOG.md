# Changelog

## 0.2.0

### New

- **Hardware and models:** finds the processor, memory, graphics cards and drives, and recommends models for eight kinds of work with reasons. Estimates and measurements are kept apart.
- **Models page:** search, install with progress, cancel and continue, test, compare, benchmark and remove models. Another local server with OpenAI addresses, such as LM Studio or llama.cpp, can be used next to Ollama.
- **Benchmarks** for speed, loading, context, instructions, reasoning, programming and tools. Their results improve the recommendations.
- **Appearance studio:** eight themes, six workspaces, own colors, fonts, shapes, layout, background pictures and safe custom CSS, with undo, saving, export and import.
- **Conversations:** edit a message, ask again, continue from any point in a new conversation, search everywhere, favorites, archive, export and import, pause and continue.
- **Projects** with own instructions, permissions and model, a search index, tasks and memories.
- **Documents:** reads Word, Excel, PowerPoint and PDF, creates Word, Excel and PDF, and changes Word and Excel files without losing their format.
- **Pictures and speech:** shows pictures in the conversation, lets models that can see look at files and websites, and reads answers aloud. Dictation, transcription and creating pictures work with programs you run yourself.
- Rules for every single tool, own keyboard shortcuts, a command list and a storage overview.
- A portable version.

### Changed

- The scripts no longer download a model by themselves. Hearth recommends one at the first start.
- Values for MCP servers are encrypted with the Windows account. Existing ones are converted at the first start.
- AMD graphics cards get the extra part of Ollama they need.

## 0.1.0

First version: an assistant that plans, edits files, runs commands, uses a browser and remembers, with local models through Ollama.
