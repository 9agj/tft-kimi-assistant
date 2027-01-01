export function el(tag, attrs, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value == null) continue
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value)
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (['checked', 'disabled', 'hidden', 'selected', 'value', 'className'].includes(key)) node[key] = value
    else node.setAttribute(key, String(value))
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && typeof child !== 'boolean') node.append(child)
  }
  return node
}

export const imagePath = /^icons\/[a-f0-9]{64}\.png$/
export function icon(entity, size = 40) {
  const name = entity?.name || '未知'
  const image = el('img', { class: 'km-icon', alt: name, width: size, height: size, loading: 'lazy', decoding: 'async', draggable: 'false' })
  function fallback() {
    image.replaceWith(el('span', { class: 'km-fallback', title: `${name}图片读取失败` }, name))
  }
  image.addEventListener('error', fallback, { once: true })
  if (imagePath.test(entity?.icon)) image.src = entity.icon
  else queueMicrotask(fallback)
  return image
}
export const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : '—'
export const pct = (value, digits = 1) => Number.isFinite(value) ? num(value * 100, digits) + '%' : '—'
