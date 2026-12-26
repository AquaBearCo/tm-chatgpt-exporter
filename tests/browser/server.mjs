import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { FILES, PLAIN_ID, RICH_ID, createAccount } from './fixtures.mjs'

/**
 * A stand-in for chatgpt.com. Firefox reaches it through an HTTP proxy that
 * sends every CONNECT for chatgpt.com to the local TLS server and refuses
 * everything else that is not on `allowHosts`, so a test run cannot leak out.
 */

// 10 - The page: ChatGPT's sidebar, collapsed rail, thread and composer, all synthetic
const page = nonce => `<!doctype html><html lang="en" class="light"><head><meta charset="utf-8"><title>ChatGPT</title>
<style nonce="${nonce}">
body{margin:0;font:14px sans-serif;display:flex;height:100vh}
#sidebar{width:260px;display:flex;flex-direction:column;background:#f9f9f9}
#sidebar [data-app-action-sidebar-scroll]{flex:1;overflow:auto}
#sidebar a{display:block;padding:8px}
#footer{padding:6px}#footer button{width:100%;height:44px}
#rail{width:52px;display:flex;flex-direction:column;justify-content:flex-end}
#rail.off,#sidebar.off{display:none}
main{flex:1;display:flex;flex-direction:column}
#thread{flex:1;overflow:auto;padding:16px}
#composer{margin:12px auto;width:60%;height:48px}
.dark body{background:#212121;color:#eee}
</style></head><body>
<div id="shell" style="display:contents"></div>
<script nonce="${nonce}">
const render = () => {
    const shell = document.getElementById('shell') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'shell' }))
    shell.innerHTML = \`
<div id="sidebar"><div data-app-action-sidebar-scroll><nav>
<a href="/">New chat</a><a href="/library">Library</a>
<a href="/c/${RICH_ID}">Hermes Configuration</a><a href="/c/${PLAIN_ID}">Plain chat</a></nav></div>
<div id="footer"><button id="profile" aria-haspopup="menu">Profile</button></div></div>
<div id="rail" class="off" data-app-navigation-rail><div><button aria-haspopup="menu">P</button></div></div>
<main><div id="thread" data-app-action-timeline-scroll></div><textarea id="composer"></textarea></main>\`
    thread()
}
const thread = () => {
    const id = (location.pathname.match(/\\/c\\/([0-9a-f-]+)/) || [])[1]
    document.title = id === '${RICH_ID}' ? 'Hermes Configuration' : id ? 'Plain chat' : 'ChatGPT'
    document.getElementById('thread').innerHTML = id
        ? '<div data-chatgpt-conversation-selection-target><div data-turn-key="1"><div data-chatgpt-search-message-ids="u1">Question</div></div><div data-turn-key="2"><div data-chatgpt-search-message-ids="a1 t1">Answer</div></div></div>'
        : '<h1>' + location.pathname + '</h1>'
}
render()
document.addEventListener('click', (e) => {
    const a = e.target.closest('#shell a'); if (!a) return
    e.preventDefault(); history.pushState({}, '', a.href); thread()
})
addEventListener('popstate', thread)
window.profileClicks = 0
document.addEventListener('click', (e) => { if (e.target.id === 'profile') window.profileClicks++ })
window.mock = {
    rerender: render,
    replaceBody() { const b = document.createElement('body'); document.documentElement.replaceChild(b, document.body); render() },
    toggleSidebar() { document.getElementById('sidebar').classList.toggle('off'); document.getElementById('rail').classList.toggle('off') },
}
</script></body></html>`

// 20 - Server state the tests can steer
export function createState() {
    return {
        account: createAccount(),
        requests: [],
        /** Called first for every API request; return [status, headers, body] to override the answer */
        intercept: null,
        /** Files served at /install/<name>.user.js */
        scripts: {},
        delayMs: 0,
        /** Port of the folder helper, or null while it is not running */
        helperPort: null,
    }
}

const json = (res, body, status = 200, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
}

// 30 - Routes
async function handle(state, req, res) {
    const url = new URL(req.url, 'https://chatgpt.com')
    const path = url.pathname
    if (path.startsWith('/install/')) {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
        return res.end(state.scripts[path.slice('/install/'.length)] ?? '')
    }
    if (path.startsWith('/mock-files/')) {
        const file = FILES[path.slice('/mock-files/'.length)]
        const override = state.intercept?.(path, url, req)
        if (override) return json(res, override[2] ?? {}, override[0], override[1])
        res.writeHead(file ? 200 : 404, { 'Content-Type': file?.mime ?? 'text/plain' })
        return res.end(file?.data ?? '')
    }
    if (path.startsWith('/api/') || path.startsWith('/backend-api/')) {
        state.requests.push({ method: req.method, path, query: url.search, time: Date.now() })
        if (state.delayMs) await new Promise(resolve => setTimeout(resolve, state.delayMs))
        const override = state.intercept?.(path, url, req)
        if (override) return json(res, override[2] ?? {}, override[0], override[1])

        if (path === '/api/auth/session') return json(res, { accessToken: 'SECRET-MOCK-TOKEN', user: { email: 'synthetic@example.com' } })
        if (path.includes('/accounts/check/')) return json(res, { accounts: {}, account_ordering: [] })
        if (path.includes('/gizmos/snorlax/sidebar')) return json(res, { items: [], cursor: null })
        if (path === '/backend-api/conversations') {
            const offset = Number(url.searchParams.get('offset'))
            const limit = Number(url.searchParams.get('limit'))
            const all = [...state.account].map(([id, c]) => ({ id, title: c.title, create_time: new Date(c.create_time * 1000).toISOString(), update_time: new Date(c.update_time * 1000).toISOString(), is_starred: null, gizmo_id: null }))
            return json(res, { items: all.slice(offset, offset + limit), total: all.length, offset, limit })
        }
        const download = (id) => {
            const file = FILES[id]
            return file
                ? json(res, { status: 'success', download_url: `https://chatgpt.com/mock-files/${id}?id=${id}&sig=SECRET-SIGNATURE`, file_name: file.name, mime_type: file.mime, metadata: null })
                : json(res, { status: 'error', error_code: 'file_not_found', error_message: null })
        }
        const file = /^\/backend-api\/files\/download\/([^/]+)$/.exec(path)
        if (file) return download(file[1])
        if (/^\/backend-api\/conversation\/[^/]+\/interpreter\/download$/.test(path)) return download('file_gen1')
        const conversation = /^\/backend-api\/conversation\/([^/]+)$/.exec(path)
        if (conversation) {
            const found = state.account.get(conversation[1])
            return found ? json(res, found) : json(res, { detail: 'not found' }, 404)
        }
        return json(res, {}, 404)
    }
    const nonce = 'mock'
    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'`,
    })
    res.end(page(nonce))
}

// 40 - TLS server plus the proxy in front of it
export async function startServer({ dir, state = createState(), allowHosts = [] }) {
    const tls = https.createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (req, res) => {
        handle(state, req, res).catch((error) => {
            console.error(error)
            res.destroy()
        })
    })
    await new Promise(resolve => tls.listen(0, '127.0.0.1', resolve))
    const refused = new Set()
    const proxy = http.createServer((req, res) => {
        // The folder helper's address leads to the helper of the test, never to the one of the user
        const url = URL.canParse(req.url) ? new URL(req.url) : null
        if (url?.host !== '127.0.0.1:47615' || !state.helperPort) return res.writeHead(403).end()
        const host = `127.0.0.1:${state.helperPort}`
        const forward = http.request({ host: '127.0.0.1', port: state.helperPort, method: req.method, path: url.pathname + url.search, headers: { ...req.headers, host } }, (answer) => {
            res.writeHead(answer.statusCode, answer.headers)
            answer.pipe(res)
        })
        forward.on('error', () => res.destroy())
        req.pipe(forward)
    })
    proxy.on('connect', (req, client, head) => {
        const [host, port] = req.url.split(':')
        const local = host === 'chatgpt.com'
        if (!local && !allowHosts.includes(host)) {
            refused.add(host)
            return client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
        }
        const upstream = local ? net.connect(tls.address().port, '127.0.0.1') : net.connect(Number(port), host)
        upstream.on('connect', () => {
            client.write('HTTP/1.1 200 OK\r\n\r\n')
            upstream.write(head)
            upstream.pipe(client).pipe(upstream)
        })
        upstream.on('error', () => client.destroy())
        client.on('error', () => upstream.destroy())
    })
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
    return {
        state,
        refused,
        proxyPort: proxy.address().port,
        close() {
            proxy.close()
            proxy.closeAllConnections?.()
            tls.close()
            tls.closeAllConnections()
        },
    }
}
