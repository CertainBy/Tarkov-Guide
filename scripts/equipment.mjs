// A handbook category may contain multiple calibers (notably grenades and flares).
const calibers = {
  '556x45NATO': '5.56×45 NATO',
  '12g': '12/70',
  '762x54R': '7.62×54R',
  '762x39': '7.62×39',
  '40mmRU': '40 mm VOG',
  '9x19PARA': '9×19',
  '545x39': '5.45×39',
  '762x25TT': '7.62×25 TT',
  '9x18PM': '9×18 PM',
  '9x39': '9×39',
  '762x51': '7.62×51 NATO',
  '366TKM': '.366 TKM',
  '9x21': '9×21',
  '20g': '20/70',
  '46x30': '4.6×30',
  '127x55': '12.7×55',
  '57x28': '5.7×28',
  '1143x23ACP': '.45 ACP',
  '23x75': '23×75',
  '40x46': '40×46',
  '762x35': '.300 Blackout',
  '86x70': '.338 Lapua Magnum',
  '9x33R': '.357 Magnum',
  '26x75': '26×75',
  '68x51': '6.8×51',
  '20x1mm': '20×1',
  '127x33': '.50 AE',
  '784x49': '.308 ME',
  '127x99': '.50 BMG',
  '93x64': '9.3×64',
  '58x42': '5.8×42',
}

const kinds = {
  ItemPropertiesArmor: '防弹衣',
  ItemPropertiesChestRig: '装甲胸挂',
  ItemPropertiesHelmet: '头盔与头部防护',
  ItemPropertiesArmorAttachment: '护甲附件',
  ItemPropertiesGlasses: '护目镜',
}

const materials = {
  Aramid: '芳纶',
  Ceramic: '陶瓷',
  Glass: '玻璃',
  Titan: '钛合金',
  ArmoredSteel: '装甲钢',
  Aluminium: '铝合金',
  Combined: '复合材料',
  UHMWPE: '超高分子量聚乙烯',
}

function protection(p, zh) {
  const material = p.armorMaterial || p.material
  const zones = (p.zones || []).map((z) => {
    if (z === 'Collider Type LeftUpperArm') return '左上臂'
    if (z === 'Collider Type RightUpperArm') return '右上臂'
    return (zh[z] || z).split(/[，,]/).at(-1).trim()
  })
  return {
    rating: p.class,
    durability: p.durability,
    material: materials[material] || material,
    zones: [...new Set(zones)],
  }
}

export function equipment(rawItems, zh) {
  const ammo = {}
  const armor = {}
  for (const { id, properties: p, types, weight } of Object.values(rawItems)) {
    if (p?.class > 0 && kinds[p.propertiesType]) {
      const kind = types.includes('armorPlate') ? '插板' : kinds[p.propertiesType]
      const parts = [],
        slots = []
      for (const slot of p.armorSlots || []) {
        if (slot.allowedPlates?.length)
          slots.push({ name: zh[slot.name] || slot.name, plates: slot.allowedPlates })
        else if (slot.class > 0) parts.push(protection(slot, zh))
      }
      armor[id] = { kind, weight, ...protection(p, zh), parts, slots }
    }
    if (p?.propertiesType !== 'ItemPropertiesAmmo') continue
    const code = p.caliber?.replace(/^Caliber/, '')
    ammo[id] = {
      caliber: calibers[code] || code,
      damage: p.damage,
      count: p.projectileCount,
      pen: p.penetrationPower,
      armorDamage: p.armorDamage,
      speed: p.initialSpeed,
      tracer: p.tracer,
      recoil: p.recoilModifier,
      accuracy: p.accuracyModifier,
    }
  }
  return { ammo, armor }
}
