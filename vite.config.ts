import preact from '@preact/preset-vite'
import { defineConfig } from 'vite'
import monkey from 'vite-plugin-monkey'
import packageJson from './package.json' with { type: 'json' }
import { sbom } from './scripts/sbom-plugin'

const SCRIPT_URL = 'https://raw.githubusercontent.com/AquaBearCo/chatgpt-exporter/master/dist/ChatGPT-Exporter-AB-Fork.user.js'

// https://vitejs.dev/config/
export default defineConfig({
    plugins: [
        sbom(packageJson),
        preact({
            devToolsEnabled: false,
            devtoolsInProd: false,
        }),
        monkey({
            entry: 'src/main.tsx',
            userscript: {
                'name': packageJson.title,
                'author': packageJson.author,
                // Its own identity, so it never gets replaced by the original script
                'namespace': packageJson.name,
                'version': packageJson.version,
                'description': packageJson.description,
                'license': packageJson.license,
                // ChatGPT navigates without reloading. A narrower list leaves the
                // script out when a tab starts on a page such as /library, and it
                // is then missing in every chat opened from there.
                'match': [
                    'https://chatgpt.com/*',
                    'https://chat.openai.com/*',
                ],
                'exclude': [
                    'https://chatgpt.com/api/*',
                    'https://chatgpt.com/auth/*',
                    'https://chatgpt.com/backend-api/*',
                    'https://chat.openai.com/api/*',
                    'https://chat.openai.com/auth/*',
                    'https://chat.openai.com/backend-api/*',
                ],
                // The folder helper in helper/, on this computer
                'connect': ['127.0.0.1'],
                'noframes': true,
                // Our own repository, never the original's. A push to master with a
                // higher version is an update for every installed copy.
                'updateURL': SCRIPT_URL,
                'downloadURL': SCRIPT_URL,
                'icon': 'https://chatgpt.com/favicon.ico',
                'run-at': 'document-end',
            },
            build: {
                fileName: 'ChatGPT-Exporter-AB-Fork.user.js',
                // Serialized into the bundle and run in the page, so it must be self-contained.
                cssSideEffects: (css: string) => {
                    const style = document.createElement('style')
                    style.textContent = css
                    let head = document.head
                    head.append(style)

                    // Hydration can drop the style from <head>, or swap <head> itself.
                    // Only watch those two levels: a subtree observer would run on
                    // every DOM change while a reply streams in.
                    const observer = new MutationObserver(() => {
                        if (document.head && document.head !== head) {
                            head = document.head
                            observer.observe(head, { childList: true })
                        }
                        if (!style.isConnected) document.head?.append(style)
                    })
                    observer.observe(document.documentElement, { childList: true })
                    observer.observe(head, { childList: true })
                },
            },
            server: {
                open: true,
            },
        }),
    ],
    build: {
        cssMinify: false,
    },
})
