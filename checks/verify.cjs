const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {execFileSync} = require('node:child_process')
const root = path.resolve(__dirname, '..')
process.chdir(root)
const files = JSON.parse(fs.readFileSync('SHA256.json', 'utf8'))
for (const [name, expected] of Object.entries(files)) {
  if (!path.resolve(name).startsWith(root + path.sep)) throw Error('Unexpected file name')
  const hash = crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')
  if (hash !== expected) throw Error('Packaged file changed: '+name+'. Use a fresh copy for setup.')
}
console.log(Object.keys(files).length+' packaged files verified.')
if (process.argv.includes('--files-only')) process.exit(0)
const run = (tool,args) => execFileSync(path.resolve('speech',tool+'.exe'),args,{encoding:'utf8',timeout:120000,windowsHide:true})
const vad = 'models/ggml-silero-v6.2.0.bin'
const sample = 'checks/jfk.wav'
const text = run('whisper-cli',['-m','models/ggml-base.en.bin','-f',sample,'--no-prints','--threads','4','--vad','-vm',vad])
if (!/fellow americans/i.test(text) || !/your country/i.test(text)) throw Error('Unexpected sample transcription')
console.log('Local speech test passed.',text.trim())
