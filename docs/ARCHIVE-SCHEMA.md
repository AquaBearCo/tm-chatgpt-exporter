# Archive format

Schema version 1.0.0. The types are in `src/archive/schema.ts`. The schema names keep `chatgpt-exporter-local` from the first release, so that readers need no change.

## One conversation

`conversation.json` is the object ChatGPT's API returned, with no value changed, plus:

- `id`: the conversation id. The original adds it too.
- `_archive`: what the exporter knows about the export.

Messages are in `mapping`, by node id. `parent` and `children` give their order and all branches. `current_node` is the end of the branch on screen. Text stays as ChatGPT sent it, with its Markdown, formulas, tables and citation markers. Sources and citations are in `message.metadata`.

Without saved files the export is this one `.json`. With files it is a `.zip` with `conversation.json`, `manifest.json`, `images/` and `files/`.

### `_archive`

| Field | Meaning |
|---|---|
| `schema`, `schema_version` | `chatgpt-exporter-local/conversation`, `1.0.0` |
| `exporter` | Name, version and the version of the original |
| `exported_at` | Start of the export, ISO 8601 UTC. The file name has the same time. |
| `status` | See below |
| `issues` | Problems other than files, such as messages missing from the server's answer |
| `conversation` | Summary: id, title, source URL, times in ISO 8601 UTC, models, counts of messages and branches |
| `list_entry` | The entry of the conversation list. Bulk exports only, otherwise `null`. |
| `assets` | Every file the conversation refers to, on all branches |

A value that ChatGPT did not send is `null`. Nothing is guessed.

### `status`

| Value | Meaning |
|---|---|
| `complete` | Every file the exporter recognizes is saved, and no message is missing |
| `complete_with_exclusions` | Some files were left out on purpose. Each has a `reason`. |
| `partial` | A file failed, or messages are missing |

### `assets`

| Field | Meaning |
|---|---|
| `kind` | `image`, `attachment`, `generated_file`, `audio` |
| `status`, `reason` | `saved`, `failed` or `excluded`, and why |
| `source` | The reference in the conversation, unchanged. Use it to match a file to its message. |
| `file_id`, `original_name`, `mime_type` | As far as known |
| `path` | Relative to `conversation.json` |
| `data_base64` | Instead of `path`, with images set to "embed" |
| `size_bytes`, `sha256` | Of the saved file |
| `node_ids` | Keys in `mapping` of the messages that refer to it |

## `manifest.json`

The same content as `_archive`, plus `files`: `path`, `mime_type`, `size_bytes` and `sha256` of every file in the ZIP except the manifest.

## Bulk export

With the folder helper, a bulk export writes one file per conversation, as above, and no bulk manifest. The rest of this section is about browser downloads.

One folder per conversation, each a full archive as above, always with a manifest. The `manifest.json` at the top has the schema `chatgpt-exporter-local/bulk`:

| Field | Meaning |
|---|---|
| `status` | `partial` if anything is missing, else `complete` |
| `batch`, `project` | Part number and total, and the project if one was selected |
| `requested` | Conversations this batch was meant to hold |
| `conversations` | Id, title, folder, status and file counts of each saved one |
| `failures` | Those that failed, with the reason |
| `not_exported` | Those left out because the export was cancelled |

A folder export writes the same files, with the top manifest as `ChatGPT_..._BULK-json.manifest.json`.

## Compatibility

Readers of the original's JSON can ignore `_archive`. One thing differs: image references stay as ChatGPT sent them, where the original replaced them with Base64. The bulk export can load these files again and drops `_archive` when it does.
