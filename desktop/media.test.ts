import {it,expect} from 'vitest'
import {PitchDetector} from 'pitchy'
import {FaceLandmarker,PoseLandmarker} from '@mediapipe/tasks-vision'
import WaveSurfer from 'wavesurfer.js'
import Regions from 'wavesurfer.js/dist/plugins/regions.esm.js'
import {DatabaseSync} from 'node:sqlite'
import {z} from 'zod'
it('resolves local analysis and replay plug-ins',()=>{
  for (const f of [FaceLandmarker.createFromOptions,PoseLandmarker.createFromOptions,WaveSurfer.create,Regions.create]) expect(typeof f).toBe('function')
})
it('recognises a generated 220 Hz reference tone',()=>{
  const rate=16000
  const samples=Float32Array.from({length:2048},(_,i)=>0.7*Math.sin(2*Math.PI*220*i/rate))
  const [pitch,confidence]=PitchDetector.forFloat32Array(2048).findPitch(samples,rate)
  expect(Math.abs(pitch-220)).toBeLessThan(1)
  expect(confidence).toBeGreaterThan(0.95)
})
it('can store and retrieve a practice duration locally',()=>{
  const db=new DatabaseSync(':memory:')
  try{db.exec('CREATE TABLE take(seconds INTEGER)')
    db.prepare('INSERT INTO take VALUES (?)').run(60)
    const row=z.object({seconds:z.number()}).parse(db.prepare('SELECT seconds FROM take').get())
    expect(row.seconds).toBe(60)
  }finally{db.close()}
})
