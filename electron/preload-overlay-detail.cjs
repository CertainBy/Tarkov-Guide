'use strict'

// No renderer bridge. Only local gallery images and plain text reach the DOM.
const { ipcRenderer } = require('electron')

window.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id)
  const photo = $('photo')
  let images = []
  let current = 0
  function zoom(active) {
    photo.setAttribute('aria-pressed', String(active))
    photo.setAttribute('aria-label', active ? '还原实景图' : '放大实景图')
    photo.title = active ? '移动鼠标查看细节，点击还原' : '点击放大'
  }
  function showImage(index) {
    current = (index + images.length) % images.length
    const image = images[current]
    const img = new Image()
    img.alt = image.caption || '任务实景图'
    img.draggable = false
    img.onerror = () => {
      if (img.parentNode !== photo) return
      photo.textContent = '图片未能加载'
      photo.disabled = true
    }
    zoom(false)
    photo.disabled = false
    photo.replaceChildren(img)
    img.src = image.src
    $('counter').textContent = (current + 1) + ' / ' + images.length
    $('caption').textContent = image.caption
  }
  function pan(event) {
    const box = photo.getBoundingClientRect()
    const x = 100 * (event.clientX - box.left) / box.width
    const y = 100 * (event.clientY - box.top) / box.height
    if (photo.firstElementChild) photo.firstElementChild.style.transformOrigin = x + '% ' + y + '%'
  }
  photo.onclick = event => {
    pan(event)
    zoom(photo.getAttribute('aria-pressed') !== 'true')
  }
  photo.onpointermove = event => {
    if (photo.getAttribute('aria-pressed') === 'true') pan(event)
  }
  $('prev').onclick = () => showImage(current - 1)
  $('next').onclick = () => showImage(current + 1)
  document.querySelector('header button').onclick = () => window.close()

  function list(title, rows, ordered = false) {
    if (!rows.length) return
    const heading = document.createElement('h3')
    heading.textContent = title
    const group = document.createElement(ordered ? 'ol' : 'ul')
    for (const text of rows) {
      const line = document.createElement('li')
      line.textContent = text
      group.append(line)
    }
    $('sections').append(heading, group)
  }

  ipcRenderer.on('detail:content', (_event, { kind, title, sub, info, gallery, walkthrough }) => {
    document.body.dataset.kind = kind
    document.querySelector('strong').textContent = kind === 'exit' ? '撤离点' : '任务目标'
    document.querySelector('h1').textContent = title
    document.querySelector('small').textContent = sub
    document.querySelector('p').textContent = info
    images = gallery?.images || []
    $('gallery').hidden = !images.length
    photo.replaceChildren()
    if (images.length) {
      $('photoLabel').textContent = gallery.label
      $('tips').textContent = gallery.tips
      document.querySelector('nav').hidden = images.length < 2
      showImage(0)
    }
    $('guide').hidden = !walkthrough
    $('sections').replaceChildren()
    if (walkthrough) {
      $('tip').textContent = walkthrough.tip
      list('携带物品', walkthrough.equipment)
      list('任务步骤', walkthrough.steps, true)
      list('注意事项', walkthrough.warnings)
    }
    document.querySelector('main').scrollTop = 0
  })
})
