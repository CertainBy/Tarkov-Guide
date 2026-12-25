import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeFitView,
  computeLabelScale,
  computeMarkerScale,
  computeZoomView,
  ensureTerminalStoryExit,
  exitDisplayName,
  FLOOR_NAMES,
  floorLabel,
  floorLabelList,
  getMapFloors,
  getMapLandmarks,
  goalInfo,
  labelHalfSize,
  selfPositionSvg,
} from '../web/map-canvas.js'

test('map-canvas floor and landmark helpers handle missing and layered map data', () => {
  assert.deepEqual(getMapFloors(null), [])
  assert.deepEqual(getMapFloors({ ground: 'ground', layers: ['upper', null] }), ['ground', 'upper'])
  assert.equal(floorLabel('Ground_Level'), FLOOR_NAMES.Ground_Level)
  assert.equal(floorLabel('unknown-floor'), 'unknown-floor')
  assert.equal(floorLabelList(['Ground_Level', 'unknown-floor']), FLOOR_NAMES.Ground_Level + ' / unknown-floor')
  assert.equal(floorLabelList([]), '')
  assert.deepEqual(getMapLandmarks({ test: [[12, -4, 'Outpost', { en: 'Outpost', tier: 2, floors: ['upper'] }]] }, 'test'), [
    { index: 0, at: [12, -4], name: 'Outpost', en: 'Outpost', tier: 2, floors: ['upper'], alias: [], note: '' },
  ])
})

test('map-canvas fit and zoom helpers preserve the view center and clamp scale', () => {
  const fitted = computeFitView({ region: { w: 1000, h: 500 }, key: 'woods', width: 800, height: 600 })
  assert.equal(fitted.initial, fitted.s)
  assert.ok(fitted.s > 0)
  const zoomed = computeZoomView(fitted, 2, 400, 300)
  assert.equal(zoomed.s, fitted.s * 2)
  assert.equal((400 - zoomed.x) / zoomed.s, (400 - fitted.x) / fitted.s)
  const min = computeZoomView(fitted, 0.01, 400, 300)
  assert.equal(min.s, fitted.initial * 0.55)
  const max = computeZoomView(fitted, 100, 400, 300)
  assert.equal(max.s, fitted.initial * 9)
  assert.equal(computeMarkerScale(1), 1)
  assert.ok(computeMarkerScale(0.55) < 1 && computeMarkerScale(0.55) >= 0.68)
  assert.ok(computeMarkerScale(2) > 1 && computeMarkerScale(2) < 1.85)
  assert.equal(computeMarkerScale(9), 1.85)
  assert.equal(computeMarkerScale(9, true), 1.65)
  assert.equal(computeLabelScale(1), 1)
  assert.equal(computeLabelScale(NaN), 1)
  assert.ok(computeLabelScale(0.55) < 1 && computeLabelScale(0.55) >= 0.78)
  assert.ok(computeLabelScale(2) > 1 && computeLabelScale(2) < 1.32)
  assert.equal(computeLabelScale(9), 1.32)
  assert.equal(computeLabelScale(9, true), 1.25)
})

test('map-canvas display helpers provide bounded label sizes, position SVG, and terminal story exit', () => {
  assert.deepEqual(labelHalfSize('A', 3, true), [14, 8])
  assert.ok(labelHalfSize('Long landmark name', 1)[0] > labelHalfSize('A', 1)[0])
  assert.match(selfPositionSvg({ heading: { screenDeg: 90 } }), /rotate\(90\.0 24 24\)/)
  assert.doesNotMatch(selfPositionSvg({ heading: { screenDeg: 90 } }, false), /rotate\(/)
  assert.match(goalInfo({ name: 'Locate the cache' }, 15), /^Locate the cache.*15 m$/)
  const maps = { terminal: { exits: [{ en: 'Story evacuation' }] } }
  ensureTerminalStoryExit(maps)
  assert.equal(maps.terminal.exits.length, 1)
  const empty = { terminal: { exits: [] } }
  ensureTerminalStoryExit(empty)
  assert.equal(empty.terminal.exits.length, 1)
  assert.equal(exitDisplayName({ name: 'Checkpoint' }), 'Checkpoint')
})
