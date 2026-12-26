// Synthetic conversations only. Nothing here comes from a real chat.

// 10 - Ids
export const RICH_ID = '75ac93e1-1234-4567-8901-123456789abc'
export const PLAIN_ID = '11111111-2222-4333-8444-555555555555'
export const bulkId = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// 20 - Binary files the mock API serves, keyed by file id
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
export const FILES = {
    'file_img1': { name: 'diagram.png', mime: 'image/png', data: png },
    'file-doc1': { name: 'notes été.txt', mime: 'text/plain', data: Buffer.from('uploaded synthetic notes\n') },
    'file_gen1': { name: 'report.csv', mime: 'text/csv', data: Buffer.from('a,b\n1,2\n') },
}

// 30 - Conversation builders
const message = (id, role, content, metadata = {}, time = 1_766_000_000) => ({
    id,
    author: { role, name: null, metadata: {} },
    create_time: time,
    update_time: null,
    content,
    status: 'finished_successfully',
    end_turn: true,
    weight: 1,
    metadata,
    recipient: 'all',
    channel: null,
})
const text = (...parts) => ({ content_type: 'text', parts })

export function plainConversation(id, title, updateTime = 1_766_000_100) {
    return {
        title,
        create_time: 1_766_000_000.25,
        update_time: updateTime,
        mapping: {
            root: { id: 'root', message: null, parent: null, children: ['u1'] },
            u1: { id: 'u1', message: message('u1', 'user', text(`Question in ${title}`)), parent: 'root', children: ['a1'] },
            a1: { id: 'a1', message: message('a1', 'assistant', text('Synthetic answer.'), { model_slug: 'gpt-test' }, 1_766_000_010), parent: 'u1', children: [] },
        },
        moderation_results: [],
        current_node: 'a1',
        conversation_id: id,
        default_model_slug: 'gpt-test',
        is_archived: false,
        safe_urls: [],
    }
}

export function richConversation() {
    const markdown = [
        '# Heading',
        '```js\nconst a = 1\n```',
        'Inline $x^2$ and\n\n$$\\int_0^1 x\\,dx$$',
        '| a | b |\n|---|---|\n| 1 | 2 |',
        'Get the [report](sandbox:/mnt/data/report.csv).',
        '\uE200cite\uE202turn0search0\uE201',
    ].join('\n\n')
    const conversation = plainConversation(RICH_ID, 'Hermes Configuration')
    Object.assign(conversation.mapping, {
        u1: {
            id: 'u1',
            parent: 'root',
            children: ['a1', 'a2'],
            message: message('u1', 'user', {
                content_type: 'multimodal_text',
                parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_img1', width: 1, height: 1, size_bytes: png.length, fovea: 0 }, 'Describe this 你好'],
            }, {
                attachments: [
                    { id: 'file_img1', name: 'diagram.png', mime_type: 'image/png', size: png.length },
                    { id: 'file-doc1', name: 'notes été.txt', mime_type: 'text/plain', size: 25 },
                ],
            }),
        },
        a1: { id: 'a1', parent: 'u1', children: [], message: message('a1', 'assistant', text('First, discarded branch.'), { model_slug: 'gpt-old' }, 1_766_000_010) },
        a2: {
            id: 'a2',
            parent: 'u1',
            children: ['t1'],
            message: message('a2', 'assistant', { content_type: 'thoughts', thoughts: [{ summary: 'Reading the image', content: 'Displayed summary.', chunks: [], finished: true }] }, { model_slug: 'gpt-test' }, 1_766_000_011),
        },
        t1: {
            id: 't1',
            parent: 'a2',
            children: [],
            message: message('t1', 'assistant', text(markdown), {
                model_slug: 'gpt-test',
                content_references: [{
                    type: 'grouped_webpages',
                    matched_text: '\uE200cite\uE202turn0search0\uE201',
                    start_idx: 0,
                    end_idx: 1,
                    alt: '([Example](https://example.com/))',
                    items: [{ title: 'Example', url: 'https://example.com/' }],
                }],
            }, 1_766_000_020),
        },
    })
    conversation.current_node = 't1'
    conversation.unknown_future_field = { kept: true }
    return conversation
}

// 40 - What the mock account holds: two named chats and `bulk` numbered ones
export function createAccount(bulk = 250) {
    const conversations = new Map()
    conversations.set(RICH_ID, richConversation())
    conversations.set(PLAIN_ID, plainConversation(PLAIN_ID, 'Plain chat: a/b?'))
    for (let i = 1; i <= bulk; i++) conversations.set(bulkId(i), plainConversation(bulkId(i), `Bulk chat ${i}`, 1_765_000_000 - i))
    return conversations
}
