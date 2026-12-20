import { readFile, writeFile } from 'node:fs/promises'
import { dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rslib/core'
import { createNodeLibConfig } from 'config/rslib.config'

const config = createNodeLibConfig()
export default defineConfig({
  ...config,
  plugins: [...(config.plugins ?? []), {
    name: 'kimi:shared-dts-path',
    setup(api) {
      api.onAfterBuild({
        order: 'post',
        async handler() {
          // DTS worker 在 pre hook 完成；仅校正原声明搬入 dist/src 后的相对深度。
          const declaration = new URL('./dist/src/types.d.ts', import.meta.url)
          const shared = new URL('../../../shared/snapshot-eligibility.mjs', import.meta.url)
          const emitted = await readFile(declaration, 'utf8')
          const original = '../../../../shared/snapshot-eligibility.mjs'
          if (!emitted.includes(original)) throw new Error('shared DTS import missing from emitted types.d.ts')
          const relocated = relative(dirname(fileURLToPath(declaration)), fileURLToPath(shared)).split('\\').join('/')
          await writeFile(declaration, emitted.replaceAll(original, relocated))
        },
      })
    },
  }],
})
