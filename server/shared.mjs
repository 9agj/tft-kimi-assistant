import { createHash } from 'node:crypto'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export function id(table, key) {
  if (!table || typeof key !== 'string' || !key.trim()) throw Error('实体键无效')
  return BigInt('0x' + sha256(`${table}\0${key}`).slice(0, 24)).toString()
}
export function requireData(ok, reason) {
  if (!ok) throw new Error(reason)
}
export async function concurrent(rows, limit, fn) {
  const queue = rows.entries()
  const result = []
  let failure
  async function worker() {
    for (const [index, row] of queue) {
      if (failure) return
      try { result[index] = await fn(row, index) } catch (e) { failure = e; return }
    }
  }
  await Promise.all(Array.from({length: limit}, worker))
  if (failure) throw failure
  return result
}
