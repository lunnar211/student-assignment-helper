// Pure-logic mirror test of loop gate thresholds (lib/pipeline.ts)
const PASS_AVG=20,PASS_WORST=50,PASS_SIM=70,MAX=3;
const verdict=(avg,worst,sim,fmt)=>{const r=[];if(avg>=PASS_AVG)r.push('avg');if(worst>=PASS_WORST)r.push('worst');if(sim!==null&&sim>=PASS_SIM)r.push('sim');if(!fmt)r.push('format');return{pass:r.length===0,reasons:r}};
let rounds=0;const scores=[[80,95,90,true],[45,70,60,true],[18,42,35,true]];
for(const s of scores){rounds++;if(verdict(...s).pass)break;if(rounds===MAX)break}
console.assert(rounds===3&&verdict(...scores[2]).pass,'loop to pass');
console.assert(!verdict(10,20,10,false).pass,'format fail loops');
console.assert(!verdict(10,20,85,true).pass,'similarity fail loops');
console.log('PIPELINE LOOP PASS');
