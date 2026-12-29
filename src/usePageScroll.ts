import { useLayoutEffect, useRef, useState } from 'react'

// Page boxes stay in the document even when their canvases have been released.
// Offsets are relative to the list so a jump leaves the normal top padding visible.
export function usePageScroll(total: number, initialPage = 1) {
  const panel = useRef<HTMLDivElement>(null)
  const [current, activate] = useState(initialPage)
  const [target, request] = useState({ page: initialPage })
  const [near, setNear] = useState(new Set<number>())
  const anchor = useRef({ page: initialPage, fraction: 0, top: 0 })

  function jump(page: number) {
    activate(page)
    request({ page })
  }

  useLayoutEffect(() => {
    const box = panel.current!
    const list = box.firstElementChild as HTMLElement
    const rows = list.children as HTMLCollectionOf<HTMLElement>
    const observer = new IntersectionObserver(
      (entries) => {
        setNear((old) => {
          const next = new Set(old)
          for (const entry of entries) {
            const page = Number((entry.target as HTMLElement).dataset.page)
            if (entry.isIntersecting) next.add(page)
            else next.delete(page)
          }
          return next
        })
      },
      { root: box, rootMargin: '480px 0px' },
    )
    for (const row of rows) observer.observe(row)

    function track() {
      const top = box.scrollTop
      if (top === anchor.current.top) return
      const middle = top + box.clientHeight / 2 - list.offsetTop
      let lo = 0
      let hi = rows.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        const boundary = (rows[mid].offsetTop + rows[mid].offsetHeight + rows[mid + 1].offsetTop) / 2
        if (middle < boundary) hi = mid
        else lo = mid + 1
      }
      if (top <= 1) lo = 0
      else if (top + box.clientHeight >= box.scrollHeight - 1) lo = rows.length - 1
      const row = rows[lo]
      anchor.current = { page: lo + 1, fraction: (top - row.offsetTop) / row.offsetHeight, top }
      activate(lo + 1)
    }

    // Resolving the actual dimensions of an earlier page or changing zoom must
    // not displace the reader to a different page.
    const resize = new ResizeObserver(() => {
      const a = anchor.current
      const row = rows[a.page - 1]
      if (!row) return
      box.scrollTop = row.offsetTop + row.offsetHeight * a.fraction
      a.top = box.scrollTop
    })
    resize.observe(list)
    resize.observe(box)
    box.addEventListener('scroll', track)
    return () => {
      box.removeEventListener('scroll', track)
      resize.disconnect()
      observer.disconnect()
    }
  }, [total])

  useLayoutEffect(() => {
    const box = panel.current!
    const row = box.firstElementChild!.children[target.page - 1] as HTMLElement
    box.scrollTo(0, row.offsetTop)
    anchor.current = { page: target.page, fraction: 0, top: box.scrollTop }
  }, [target])

  return { panel, current, activate, jump, near }
}
