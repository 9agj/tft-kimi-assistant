export function openSolver() {
  if (window.Kimi?.openSolver) return window.Kimi.openSolver()
  window.open('https://tftloop.com/', '_blank', 'noopener,noreferrer')
}
