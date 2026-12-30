import assert from 'node:assert/strict'
import test from 'node:test'
import { taskGraph, taskRoute, treeLayout } from '../web/task-tree.js'
import { taskIndex, conditionText } from '../web/task-book.js'
import { storyTasks } from '../web/story-tasks.js'
import tasks from '../web/tasks.json' with { type: 'json' }

const graph = taskGraph([...taskIndex(tasks, storyTasks).values()])
const chemical = tasks.find(t => t.en === 'Chemical - Part 4').id

test('化学品 - 4 的直接后续区分进行中与失败分支', () => {
  const edges = treeLayout(graph).edges.filter(e => e.from === chemical)
  const names = edges.map(e => graph.byId.get(e.to).name)
  assert.deepEqual(new Set(names), new Set(['出于好奇', '大客户', '收买人心']))
  assert.deepEqual(edges.map(e => conditionText(e.states)).sort(), ['已失败', '进行中', '进行中'])
})

test('全局图按商人分列、前置在上、不重叠，特殊前置以 ID 区分重名任务', () => {
  const { positions, edges, columns } = treeLayout(graph)
  assert.equal(positions.size, graph.byId.size)
  assert.equal(new Set([...positions.values()].map(p => p.col + ',' + p.row)).size, positions.size)
  for (const e of edges) assert.ok(positions.get(e.from).row < positions.get(e.to).row)
  assert.equal(edges.filter(e => e.states).length, 24)
  assert.deepEqual(graph.before.get('5bc4856986f77454c317bea7'), ['5bc4836986f7740c0152911c'])
  for (const [id, p] of positions) assert.equal(p.col, columns.get(graph.byId.get(id).trader).index)
})

test('任务线含跨商人前后关系，不带兄弟分支，缺失引用和循环不会阻塞布局', () => {
  const curiosity = tasks.find(t => t.name === '出于好奇')
  const route = taskRoute(graph, curiosity.id).ids
  assert.ok(route.has(chemical))
  assert.ok(route.has(tasks.find(t => t.en === 'Chemical - Part 1').id))
  assert.ok(!route.has(tasks.find(t => t.name === '大客户').id))
  const cycle = taskGraph([{ id: 'a', needs: ['b', 'c'] }, { id: 'b', needs: ['a'] }])
  assert.deepEqual(taskRoute(cycle, 'a').ids, new Set(['a', 'b']))
  assert.equal(treeLayout(cycle).positions.size, 2)
})

test('分支汇合时不高亮绕开当前任务的连线，同一终点的特殊条件分行放置', () => {
  const fork = taskGraph([
    { id: 'a' }, { id: 'b', needs: ['a'] },
    { id: 'c', statusNeeds: [{ id: 'a', states: ['active'] }, { id: 'b', states: ['failed'] }] },
  ])
  const route = taskRoute(fork, 'b')
  const layout = treeLayout(fork)
  assert.deepEqual(layout.edges.filter(route.includesEdge).map(e => e.from + e.to), ['ab', 'bc'])
  assert.deepEqual(layout.edges.filter(e => e.to === 'c').map(e => e.slot), [0, 1])
  assert.deepEqual(layout.offsets, [0, 0, 1])
})
