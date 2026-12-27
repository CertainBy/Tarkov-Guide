import { deriveGuideImageUrl, guideImageFallbackUrl, collectTaskDetailGuides, matchTaskGuide, normalizeTaskGuidesIndex } from './task-guides.js'

export function createGuideGallery({ $, esc, icon, btn, task, lightbox, isOnlineGuidesEnabled }) {
  let taskGuides = normalizeTaskGuidesIndex()
  async function load() {
    try {
      const r = await fetch('task-guides/index.json')
      if (!r.ok) return false
      taskGuides = normalizeTaskGuidesIndex(await r.json())
      return taskGuides.entries.length > 0
    } catch {
      return false
    }
  }
  const matchGuide = (quest) => matchTaskGuide(taskGuides, { ...quest, onlineEnabled: isOnlineGuidesEnabled() })
  const detailGuides = (t) => collectTaskDetailGuides(taskGuides, t, { onlineEnabled: isOnlineGuidesEnabled() })

  function wikiButton(t, label) {
    const url = t?.wikiLink
    if (typeof url !== 'string' || !/^https:\/\/[^/?#\\\s]+/i.test(url) || /[\\\s]/.test(url) || !URL.canParse(url)) return ''
    const parsed = new URL(url)
    if (parsed.username || parsed.password) return ''
    return btn('ext', icon('external-link', 14) + label, 'textlink', '', ' data-url="' + esc(url) + '"')
  }
  function guideImageMarkup(image, alt, { variant = 'thumb', lazy = true, wikiUrl = '', actions = true } = {}) {
    const primaryUrl = deriveGuideImageUrl(image, { variant, onlineEnabled: isOnlineGuidesEnabled() })
    const fallbackUrl = guideImageFallbackUrl(image, { onlineEnabled: isOnlineGuidesEnabled() })
    return `<div class="guide-media is-loading"><span class="guide-skeleton" aria-hidden="true">加载中…</span><img class="guide-image" src="${esc(primaryUrl)}" data-primary-url="${esc(primaryUrl)}" data-fallback-url="${esc(fallbackUrl)}" alt="${esc(image.caption || alt)}" decoding="async" referrerpolicy="no-referrer" ${lazy ? 'loading="lazy"' : ''}><div class="guide-error-box" hidden><span class="guide-unavailable">图片加载失败</span>${actions ? '<div class="guide-error-actions"><button type="button" class="guide-retry-btn" data-act="retry-guide-img">重试</button>' + (wikiUrl ? '<button type="button" class="guide-wiki-btn" data-act="ext" data-url="' + esc(wikiUrl) + '">查看 Wiki</button>' : '') + '</div>' : ''}</div></div>`
  }
  document.addEventListener('load', (e) => {
    const img = e.target
    if (!img.matches?.('img.guide-image')) return
    const media = img.closest('.guide-media')
    media?.classList.remove('is-loading')
    media?.classList.add('is-loaded')
    const errorBox = media?.querySelector('.guide-error-box')
    if (errorBox) errorBox.hidden = true
  }, true)
  document.addEventListener('error', (e) => {
    const img = e.target
    if (!img.matches?.('img.guide-image')) return
    if (img.dataset.fallbackUrl && !img.dataset.triedFallback) {
      img.dataset.triedFallback = '1'
      img.src = img.dataset.fallbackUrl
      return
    }
    img.hidden = true
    const media = img.closest('.guide-media')
    media?.classList.remove('is-loading')
    media?.classList.add('is-failed')
    const errorBox = media?.querySelector('.guide-error-box')
    if (errorBox) errorBox.hidden = false
  }, true)

  function bubblePreview(entry, wikiUrl = '') {
    const count = entry.images.length
    return `<div class="bubble-guide-box"><div class="guide-card-media">${guideImageMarkup(entry.images[0], entry.title || '点位实景图', { wikiUrl })}<button type="button" class="guide-open-btn" data-act="open-guide" aria-label="放大查看实景图"><span class="guide-badge">${count > 1 ? '1 / ' + count : '实景图'} ${icon('expand', 14)}</span></button></div></div>` +
      (entry.summary ? '<p>' + esc(entry.summary) + '</p>' : '') +
      (entry.tips ? '<p class="guide-tips">' + icon('lightbulb', 14) + ' ' + esc(entry.tips) + '</p>' : '')
  }

  function renderGuideCards(slides, scope, goalId = '', wikiUrl = '') {
    const layout = slides.length === 1 ? 'single' : 'multi'
    return `<div class="goal-guides ${layout}">${slides.map(({ entry, image }, i) => `<figure class="guide-card"><div class="guide-card-media">${guideImageMarkup(image, entry.title || '任务实景图', { wikiUrl })}<button type="button" class="guide-open-btn" data-act="open-guide" data-guide-scope="${scope}" ${goalId ? 'data-goal-id="' + esc(goalId) + '"' : ''} data-slide-index="${i}" aria-label="打开第 ${i + 1} 张实景图"><span class="guide-badge">${i + 1} ${icon('expand', 14)}</span></button></div><figcaption class="guide-card-caption">${esc(image.caption || entry.title || '任务实景图')}</figcaption></figure>`).join('')}</div>`
  }
  let slides = []
  let slideIndex = 0
  let lightboxReturnFocus = null
  let lightboxTask = null
  function openGuide(trigger, { bubbleQuest, expanded }) {
    let t, entries, startIndex = Number(trigger.dataset.slideIndex) || 0
    if (trigger.closest('#bubble')) {
      const quest = bubbleQuest?.quest
      const match = quest && matchGuide(quest)
      if (!match) return
      t = task(quest.taskId)
      entries = [match.entry]
      startIndex = 0
    } else {
      t = task(expanded)
      const guides = detailGuides(t)
      if (trigger.dataset.guideScope === 'task') entries = guides.taskLevel
      else entries = guides.byGoalId.get(trigger.dataset.goalId) || []
    }
    lightboxReturnFocus = trigger
    lightboxTask = t
    slides = entries.flatMap((entry) => entry.images.map((image) => ({ entry, image })))
    if (!slides.length) return
    const multiple = slides.length > 1
    lightbox.innerHTML = `
      <div class="lb-head">
        <div class="lb-heading">
          <small>${esc(t?.name || bubbleQuest?.title)}</small>
          <strong id="lbTitle"></strong> <span id="lbFloor"></span>
        </div>
        <span id="lbPage" aria-live="polite"></span>
        <button class="square" data-lb="close" aria-label="关闭实景图" autofocus>${icon('x', 22)}</button>
      </div>
      <div class="lb-stage">
        <div id="lbImage"></div>
        ${multiple ? `<button data-lb="prev" aria-label="上一张">${icon('chevron-left', 24)}</button>
          <button data-lb="next" aria-label="下一张">${icon('chevron-right', 24)}</button>` : ''}
      </div>
      <div class="lb-info">
        <div id="lbDetails" aria-live="polite"></div>
        ${wikiButton(t, '查看 Wiki')}
      </div>
        ${multiple ? `<div class="lb-thumbs">${slides.map(({ image, entry }, i) =>
        `<button data-lb-idx="${i}" aria-label="第 ${i + 1} 张 · ${esc(image.caption || entry.title)}">
          ${guideImageMarkup(image, entry.title, { actions: false })}
        </button>`).join('')}</div>` : ''}`
    showSlide(startIndex)
    lightbox.showModal()
  }
  function showSlide(index) {
    slideIndex = (index + slides.length) % slides.length
    const { entry, image } = slides[slideIndex]
    $('lbTitle').textContent = entry.title || '点位实景图'
    $('lbFloor').textContent = entry.floorHint
    $('lbPage').textContent = slideIndex + 1 + ' / ' + slides.length
    $('lbImage').innerHTML = guideImageMarkup(image, entry.title || '点位实景图', { variant: 'full', lazy: false, wikiUrl: lightboxTask?.wikiLink || '' })
    $('lbDetails').innerHTML =
      (image.caption ? '<strong>' + esc(image.caption) + '</strong>' : '') +
      (entry.summary ? '<p>' + esc(entry.summary) + '</p>' : '') +
      (entry.tips ? '<p class="guide-tips">' + icon('lightbulb', 15) + ' ' + esc(entry.tips) + '</p>' : '')
    $('lbDetails').parentElement.scrollTop = 0
    lightbox.querySelector('[aria-current]')?.removeAttribute('aria-current')
    const thumb = lightbox.querySelector('[data-lb-idx="' + slideIndex + '"]')
    thumb?.setAttribute('aria-current', 'true')
    thumb?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  lightbox.addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (e.target === lightbox) {
      const r = lightbox.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) lightbox.close()
    } else if (button?.dataset.lb === 'close') lightbox.close()
    else if (button?.dataset.lb === 'prev') showSlide(slideIndex - 1)
    else if (button?.dataset.lb === 'next') showSlide(slideIndex + 1)
    else if (button?.dataset.lbIdx !== undefined) showSlide(+button.dataset.lbIdx)
  })
  lightbox.addEventListener('cancel', (e) => {
    e.preventDefault()
    lightbox.close()
  })
  lightbox.addEventListener('close', () => {
    if (lightbox.open) return
    slides = []
    lightboxTask = null
    lightbox.replaceChildren()
    lightboxReturnFocus?.focus?.()
    lightboxReturnFocus = null
  })

  function retry(triggerEl) {
    const media = triggerEl?.closest('.guide-media')
    const img = media?.querySelector('img.guide-image')
    if (!img) return
    img.hidden = false
    delete img.dataset.triedFallback
    media.classList.remove('is-failed', 'is-loaded')
    media.classList.add('is-loading')
    const url = img.dataset.primaryUrl || ''
    if (/^https?:\/\//i.test(url)) {
      const retry = new URL(url)
      retry.searchParams.set('_retry', String(Date.now()))
      img.src = retry.toString()
    } else img.src = url
    const errorBox = media.querySelector('.guide-error-box')
    if (errorBox) errorBox.hidden = true
  }

  document.addEventListener('keydown', (e) => {
    if (lightbox.open) {
      if (e.key === 'Escape') {
        e.preventDefault()
        lightbox.close()
      } else if (slides.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        showSlide(slideIndex + (e.key === 'ArrowLeft' ? -1 : 1))
      }
    }
  })

  return { load, matchGuide, detailGuides, bubblePreview, wikiButton, renderGuideCards, openGuide, retry }
}
