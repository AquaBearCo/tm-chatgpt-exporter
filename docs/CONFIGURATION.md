# Settings

Stored by Tampermonkey under the key in `KEY_SETTINGS` (`src/constants.ts`), as JSON:

    { "schemaVersion": 2, "values": { ... } }

The schema, defaults and validators are in `src/settings/schema.ts`.

| Setting | Default | Allowed |
|---|---|---|
| `destination` | `folder` | Single-chat exports: `folder` (`chatgpt-export-ab` in the downloads), `browser` (downloads) |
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
| `batchSize` | `20` | 10 to 100 conversations that are fetched and then saved. This does not change the one-archive-per-chat output. |
| `maxChats` | `0` (All) | `20`, `50`, `100`, `0`. Maximum chats per export run, independent of batch size and list loading. |
| `batchWaitSeconds` | `0.4` | Finite seconds from 0 to 3600. Pause between completed batches, after saving, not before the first or after the last. |
| `batchJitterSeconds` | `0` (off) | Finite seconds from 0 to 3600. Adds a uniform random amount from 0 up to this bound to each inter-batch pause; never subtracts from the base. |
| `syncSince` | empty | `YYYY-MM-DD`. The bulk list and the sync go back to this day, in local time. Replaces `listLimit`. |
| `saveToFolder` | `false` | Kept for compatibility; bulk always writes to the export folder. |
| `controlVisible` | `true` | Show the sidebar Export entry. Tampermonkey's Open exporter command is available when the entry is not shown. |
| `controlPosition` | `bottom-left` | Position of the detached single-export status, not the sidebar entry. |
| `controlExpanded` | `false` | Kept for compatibility with the previous launcher. |

`metadata`, `timestamps*`, `thinking`, `sources` and `promptHeadings` change Markdown and HTML only. JSON always has everything ChatGPT sent. There is no limit on messages per conversation, and no language setting.

## 10 - Bulk runs

Bulk always writes one archive per conversation to the export folder, independent
of the single-chat export format and destination. An archive is a JSON file, or
a ZIP containing that chat's JSON and the files that were saved. Use the JSON as
the input for offline conversion rather than downloading again in another format.

The bulk dialog keeps **Max chats per run** (20, 50, 100, All) separate from
**Chats per batch** (10–100, default 20), **Wait between batches (seconds)** and
**Additive jitter (seconds, 0 off)**. All four preferences save immediately and
survive reopening and page reloads. Existing valid batch sizes are preserved.
The batch dropdown offers steps of 10 plus the current stored size, if different.

Sync first lists chats using the date, deduplicates and checks the saved record,
then takes the first N eligible chats before fetching any conversation. Another
sync resumes with the remaining eligible chats. Export and Retry Failed cap the
deduplicated explicit selection instead, including imported local JSON. All is
the default so existing full-run behavior stays unchanged. The date filter stays;
the run limit does not truncate list discovery or change `listLimit`.

Counts distinguish selected chats, eligible **loaded** chats, chats in the current
explicit-selection run, and the folder record total. The sync may discover more
eligible chats than currently loaded. The
folder record is the saved metadata index, not a live filesystem count: use
**Read folder** to refresh it from files on disk.

Pauses begin only after a batch finishes saving, for API and local imports alike.
The default remains the previous effective 400 ms with jitter off. With base X
and jitter J, the intended delay is X + a uniform sample in [0, J) seconds;
background timer throttling may lengthen it, never intentionally shorten it.
Waiting is announced in progress status and Cancel immediately releases the
pause. Unmount also clears it and cannot start another batch. Cancellation keeps
already saved results and reports the unexported remainder. API request spacing,
rate-limit backoff, server Retry-After and saved-file metadata are unchanged;
these controls are not retry settings. No pause runs after the final batch.

## 20 - Rules

- A change is saved at once and checked by reading it back. If that fails, the settings dialog says so.
- An invalid or missing value gets its default. The others stay.
- Unknown values are kept, for a newer version.
- Other tabs follow a change through Tampermonkey's change events.
- Version 0 stands for the original script. Its settings are imported once, and its keys stay.
- The export history has its own keys. **Reset Defaults** does not touch it.
- Conversation text and credentials are never stored here.
