# Settings

Stored by Tampermonkey under the key in `KEY_SETTINGS` (`src/constants.ts`), as JSON:

    { "schemaVersion": 1, "values": { ... } }

The schema, defaults and validators are in `src/settings/schema.ts`.

| Setting | Default | Allowed |
|---|---|---|
| `destination` | `folder` | `folder` (`chatgpt-export-ab` in the downloads), `browser` (downloads) |
| `filenameFormat` | `ChatGPT_{export_date}_{export_time}_{chat_id}_{title}` | Text up to 300 characters |
| `primaryFormat` | `json` | `json`, `markdown`, `html` |
| `metadata` | `true` | |
| `metadataFields` | Title, id, source, model, model name, created, updated, exported | Up to 100 name and value pairs |
| `timestamps` | `true` | Also turns the next three on or off |
| `timestamps24h` | `true` | |
| `timestampsHtml` | `true` | |
| `timestampsMarkdown` | `true` | |
| `thinking` | `true` | |
| `sources` | `true` | |
| `promptHeadings` | `false` | |
| `imageMode` | `files` | `files`, `embed`, `omit` |
| `attachments` | `true` | |
| `generatedFiles` | `true` | |
| `listLimit` | `200` | 100 to 20000. Conversations listed before "Load more". |
| `batchSize` | `20` | 10 to 100 conversations that are fetched and then saved. In the export folder JSON is one file per chat, otherwise one ZIP per batch. |
| `syncSince` | empty | `YYYY-MM-DD`. The bulk list and the sync go back to this day, in local time. Replaces `listLimit`. |
| `saveToFolder` | `false` | |
| `controlVisible` | `true` | |
| `controlPosition` | `bottom-left` | `bottom-left`, `bottom-right` |
| `controlExpanded` | `false` | |

`metadata`, `timestamps*`, `thinking`, `sources` and `promptHeadings` change Markdown and HTML only. JSON always has everything ChatGPT sent. There is no limit on messages per conversation, and no language setting.

## Rules

- A change is saved at once and checked by reading it back. If that fails, the settings dialog says so.
- An invalid or missing value gets its default. The others stay.
- Unknown values are kept, for a newer version.
- Other tabs follow a change through Tampermonkey's change events.
- Version 0 stands for the original script. Its settings are imported once, and its keys stay.
- The export history has its own keys. **Reset Defaults** does not touch it.
- Conversation text and credentials are never stored here.
