import { test } from 'node:test'
import assert from 'node:assert/strict'
import { geometry } from '../web/core.js'
import { locations } from '../web/landmarks.js'
import maps from '../web/maps.json' with { type: 'json' }
import tasks from '../web/tasks.json' with { type: 'json' }

// Map order, minimum label count (after merging repeated street names), and major landmarks.
const coverage = {
  'ground-zero': [14, 'TerraGroup 总部', '天际大厦', '塔科夫银行', '地下车库'],
  customs: [25, '大红仓', '三层宿舍楼', '二层宿舍楼', '堡垒', '新加油站', '老加油站'],
  woods: [16, '锯木厂', 'USEC 营地', '狙击岩', '车队'],
  factory: [27, '办公室楼', '天桥', '医疗帐篷', '叉车区'],
  interchange: [77, 'IDEA 家居', 'GOSHAN 超市', 'OLI 建材', 'Kiba 枪店', 'Techlight 电子店'],
  reserve: [30, '雷达球', '黑兵楼', '白兵楼', '火车站', '地下指挥室', 'D-2 通道'],
  shoreline: [20, '疗养院西翼', '疗养院东翼', '疗养院行政楼', '气象站'],
  lighthouse: [22, '净水厂', '1 号厂房', '2 号厂房', '3 号厂房', '灯塔岛'],
  'streets-of-tarkov': [43, 'Klimov 商场', '松林酒店', '邮局', 'LexOs 车行', '康科迪亚公寓'],
  'the-lab': [31, '停车场', '中央工作区', '服务器室', '机库', '无菌实验室'],
  'the-labyrinth': [4, '中央警报区', '毒池机关'],
  terminal: [4, '军械库区域', '码头门'],
  icebreaker: [2, '甲板通道', '船尾停机坪'],
}
const floors = (map) => (map.ground ? [map.ground, ...map.layers] : map.layers)
const nonempty = (s) => typeof s === 'string' && s.trim().length > 0
const pair = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)

test('13 张地图顺序固定，各图保留主要地标和足够的细节', () => {
  assert.deepEqual(Object.keys(locations), Object.keys(coverage))
  assert.ok(Object.values(locations).flat().length >= 280)
  for (const [key, [minimum, ...names]] of Object.entries(coverage)) {
    const list = locations[key]
    const major = list.filter((p) => p[3].tier === 1).map((p) => p[2])
    const small = ['factory', 'the-lab', 'the-labyrinth', 'terminal', 'icebreaker'].includes(key)
    assert.ok(list.length >= minimum, key)
    assert.ok(major.length >= (small ? 2 : 8) && major.length <= 16, key)
    for (const name of names) assert.ok(major.includes(name), key + ' ' + name)
  }
})

test('地标坐标在底图内，元数据合法，任一可见楼层内的中英文名和坐标均不重复', () => {
  for (const [key, list] of Object.entries(locations)) {
    const geo = geometry(key, maps[key])
    const ids = floors(maps[key])
    const seen = new Set()
    for (const p of list) {
      assert.ok(Array.isArray(p) && p.length === 4, key)
      const [x, z, name, meta] = p
      const label = key + ' ' + name
      assert.ok(pair([x, z]), label)
      const [u, v] = geo.point([x, z])
      assert.ok(u >= 0 && u <= geo.w && v >= 0 && v <= geo.h, label)
      assert.ok(nonempty(name) && nonempty(meta?.en), label)
      assert.ok([1, 2, 3].includes(meta.tier), label)
      if ('note' in meta) assert.ok(nonempty(meta.note), label)
      if ('alias' in meta) assert.ok(Array.isArray(meta.alias) && meta.alias.every(nonempty), label)
      if ('floors' in meta) assert.ok(ids.length > 1 && Array.isArray(meta.floors) && meta.floors.length, label)
      for (const id of meta.floors ?? ids) {
        assert.ok(ids.includes(id), label + ' ' + id)
        for (const [field, value] of Object.entries({ name, en: meta.en, at: [x, z] })) {
          const token = JSON.stringify([id, field, value])
          assert.ok(!seen.has(token), label + ' ' + token)
          seen.add(token)
        }
      }
    }
  }
})

test('海关三层宿舍楼和二层宿舍楼分别对应楼梯间和 114 房任务点', () => {
  for (const [name, task, goal] of [
    ['三层宿舍楼', 'Every Hunter Knows This', '三层宿舍楼'],
    ['二层宿舍楼', 'Pharmacist', '114'],
  ]) {
    const [x, z] = locations.customs.find((p) => p[2] === name)
    const points = tasks.find((t) => t.en === task).goals.find((g) => g.name.includes(goal)).points
    assert.ok(points.some(([key, u, v]) => key === 'customs' && x === u && z === v), name)
  }
})

test('室外建筑常驻，商铺、房间和地堡按各图楼层显示，街道只保留一个标注', () => {
  const check = (key, names, expected) => {
    for (const name of names) {
      const p = locations[key].find((row) => row[2] === name)
      assert.ok(p, key + ' ' + name)
      assert.deepEqual(p[3].floors, expected, name)
    }
  }
  check('ground-zero', ['地下车库'], ['Underground_Level'])
  check('customs', ['三层宿舍楼', '二层宿舍楼'])
  check('shoreline', ['疗养院西翼', '疗养院东翼', '疗养院行政楼'])
  check('reserve', ['D-2 通道', '储藏地堡', '地下指挥室'], ['Bunkers'])
  check('interchange', ['发电站', '卸货坡道', 'Scav 营地', '卡丁车场'])
  check('interchange', ['IDEA 家居', 'GOSHAN 超市', 'OLI 建材'], ['Ground_Level', 'First_Floor'])
  check('interchange', ['停车场 A', '停车场 B', '停车场 C', '停车场 D'], ['Ground_Level'])
  check('interchange', ['Kiba 枪店', 'Mantis 医疗店', 'Texho 电子店', 'EMERCOM 医疗站'], ['First_Floor'])
  check('interchange', ['Techlight 电子店', '汉堡店'], ['Second_Floor'])
  check('factory', ['医疗帐篷'], ['Ground_Floor'])
  check('factory', ['更衣室'], ['Second_Floor'])
  check('factory', ['主办公室', '天桥'], ['Third_Floor'])
  check('factory', ['地下藏匿点'], ['Basement'])
  check('the-lab', ['停车场', '医务室一层'], ['lab'])
  check('the-lab', ['二层医务室', '无菌实验室'], ['lab-2'])
  check('the-lab', ['锅炉房'], ['lab', 'lab-b'])
  check('the-lab', ['排水泵'], ['lab-b'])
  check('icebreaker', ['船尾停机坪'], ['helipad'])
  check('icebreaker', ['驾驶台'], ['deck14'])
  const streets = locations['streets-of-tarkov'].filter((p) => p[3].tier === 3)
  assert.equal(streets.length, 10)
  assert.ok(streets.every((p) => !p[3].floors))
  for (const road of ['Primorsky 大道', 'Klimov 大街']) assert.ok(streets.some((p) => p[2] === road))
})

test('仅多层地图提供楼层高度范围和可选的二维矩形，所有非地面层都能匹配', () => {
  const expected = [
    'factory', 'customs', 'shoreline', 'reserve', 'interchange', 'streets-of-tarkov',
    'the-lab', 'ground-zero', 'icebreaker',
  ]
  assert.deepEqual(Object.keys(maps).filter((k) => 'floorExtents' in maps[k]).sort(), expected.sort())
  for (const key of expected) {
    const map = maps[key]
    const ids = floors(map)
    assert.ok(Array.isArray(map.floorExtents) && map.floorExtents.length, key)
    for (const { layer, height, bounds } of map.floorExtents) {
      assert.ok(ids.includes(layer), key + ' ' + layer)
      assert.ok(pair(height) && height[0] <= height[1], key)
      if (bounds !== undefined) {
        assert.ok(Array.isArray(bounds) && bounds.length, key)
        for (const rect of bounds) assert.ok(Array.isArray(rect) && rect.length === 2 && rect.every(pair), key)
      }
    }
    const covered = new Set(map.floorExtents.map((e) => e.layer))
    // Interchange has no heightRange for the garage. Outside the mall rectangles it is the default.
    assert.deepEqual(covered, new Set(key === 'interchange' ? map.layers : ids), key)
  }
  assert.equal(maps.icebreaker.floorExtents.length, 16)
  assert.deepEqual(maps['the-lab'].floorExtents.map((e) => e.layer), ['lab-2', 'lab-b', 'lab'])
  assert.deepEqual(maps.customs.floorExtents.at(-1), { layer: 'Ground_Level', height: [-1000, 1000] })
})
