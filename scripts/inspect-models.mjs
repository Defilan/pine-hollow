import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { readdirSync } from 'node:fs'
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
const dir = 'public/assets/models'
for (const f of readdirSync(dir).filter(f => f.endsWith('.glb'))) {
  const doc = await io.read(dir + '/' + f)
  const root = doc.getRoot()
  let tris = 0, verts = 0
  const meshes = []
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices(); const pos = p.getAttribute('POSITION')
      tris += (idx ? idx.getCount() : pos.getCount()) / 3
      verts += pos.getCount()
      const mat = p.getMaterial()
      meshes.push(`${m.getName() || '?'}:${mat?.getName() || '?'}${mat?.getAlphaMode() === 'MASK' ? ':mask' : ''}`)
    }
  }
  const mats = root.listMaterials().map(m => `${m.getName()}[${m.getAlphaMode()}${m.getDoubleSided()?',2s':''}]`)
  const nodes = root.listNodes().map(n => `${n.getName()}(${n.getMesh()?.getName() || ''}, s=${n.getScale().map(v=>v.toFixed(2)).join(',')}, r=${n.getRotation().map(v=>v.toFixed(2)).join(',')}, t=${n.getTranslation().map(v=>v.toFixed(2)).join(',')})`)
  const anim = root.listAnimations().length
  // bounds from POSITION accessor min/max
  let min=[1e9,1e9,1e9], max=[-1e9,-1e9,-1e9]
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { const a=p.getAttribute('POSITION'); if(!a) continue; const mn=a.getMin([]), mx=a.getMax([]); for(let i=0;i<3;i++){min[i]=Math.min(min[i],mn[i]); max[i]=Math.max(max[i],mx[i]);} }
  console.log(`\n${f}: tris=${Math.round(tris)} verts=${verts} anim=${anim}`)
  console.log('  mats:', mats.join(' | '))
  console.log('  nodes:', nodes.slice(0,4).join(' ; '), nodes.length>4?`...+${nodes.length-4}`:'')
  console.log('  bbox min', min.map(v=>v.toFixed(2)), 'max', max.map(v=>v.toFixed(2)))
}
