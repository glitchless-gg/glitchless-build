// Summarize captures from GroomFrameTimes.h with no dependencies outside Node.js.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const round = n => Number(n.toFixed(3))
export function readFrames(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/)
  if (header !== 'frame,view,settled,ms' || !lines.length) throw Error('Expected a GroomFrameTimes CSV')
  return lines.map((line,i) => {
    const [index,view,steady,duration,...rest] = line.split(',')
    const ms = Number(duration)
    if (rest.length || index !== String(i+1) || !['dialogue','play'].includes(view) ||
        !['0','1'].includes(steady) || !Number.isFinite(ms) || ms <= 0) throw Error('Invalid timing row '+(i+2))
    return { view, settled: steady === '1', ms }
  })
}

export function summarize(frames) {
  const times = frames.map(f => f.ms).sort((a,b) => a-b)
  if (!times.length) return null
  const duration = times.reduce((a,b) => a+b,0)
  const pct = p => round(times[Math.ceil(p*times.length)-1])
  return {
    frames: times.length, seconds: round(duration/1000),
    fps: round(1000*times.length/duration), meanMs: round(duration/times.length),
    p50Ms: pct(.50), p95Ms: pct(.95), p99Ms: pct(.99), worstMs: pct(1),
    over33ms: times.filter(n => n > 2000/60).length,
  }
}

export function report(runs) {
  const frames = runs.flat()
  const by = type => summarize(frames.filter(f => f.view === type && f.settled))
  return {runs:runs.length, all:summarize(frames), dialogue:by('dialogue'), play:by('play'),
    cuts:summarize(frames.filter(f=>!f.settled))}
}

export function compare(beforeRuns,afterRuns) {
  const before = report(beforeRuns), after=report(afterRuns)
  const change = {}
  for(const view of ['all','dialogue','play','cuts']) {
    const a=before[view], b=after[view]
    change[view]=a && b ? {
      fps:round(b.fps-a.fps), percentFps:round(100*(b.fps/a.fps-1)),
      meanMs:round(b.meanMs-a.meanMs), p95Ms:round(b.p95Ms-a.p95Ms),
    } : null
  }
  const individual = runs => runs.map(frames => report([frames]))
  const trials = {before:individual(beforeRuns),after:individual(afterRuns)}
  const warnings = []
  const times = [...trials.before,...trials.after].map(t=>t.all?.seconds).filter(Boolean)
  if(times.length && Math.max(...times)>1.1*Math.min(...times))
    warnings.push('Route durations differ by over 10%. Check for stalls, skipped steps or competing work.')
  if(trials.before.length!==trials.after.length)
    warnings.push('Unequal trial counts. Inspect each run before interpreting pooled FPS.')
  else if(trials.before.length>1) {
    // Flags are supplied in matched order, even when the second pair ran in reverse.
    for(const view of ['all','dialogue','play']) {
      const deltas=trials.before.map((run,i)=>{
        const a=run[view], b=trials.after[i][view]
        return a && b ? b.fps-a.fps : null
      })
      if(deltas.some(n=>n<0)&&deltas.some(n=>n>0))
        warnings.push(view+' FPS gains reversed between pairs. Repeat matched passes and check background load.')
    }
  }
  return {before,after,change,trials,warnings}
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const def = { type:'string', multiple:true }
  const {values:{before=[],after=[]}}=parseArgs({options:{before:def,after:def}})
  if(!before.length || !after.length) throw Error('Use --before old.csv --after new.csv. Repeat the flags for additional runs.')
  const files=[...before,...after].map(name=>resolve(name))
  if(new Set(files).size!==files.length) throw Error('Each trial needs its own CSV')
  const load=name=>readFrames(readFileSync(name,'utf8'))
  console.log(JSON.stringify(compare(before.map(load),after.map(load)),null,2))
}
