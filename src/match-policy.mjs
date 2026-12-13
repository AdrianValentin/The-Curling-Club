export function side(d,uid){return d?.host?.uid===uid?'r':d?.guest?.uid===uid?'y':null;}

export function config(c){return !!c&&[2,4,6,8].includes(c.ends)&&['std','md','skins'].includes(c.form)&&typeof c.adv==='boolean';}

export function validate(old,n,uid){
  const g=n.g,c=old.cfg,p=old.g,s=side(old,uid),limit=c.form==='md'?10:16;
  if(!g||!config(c)||!Number.isSafeInteger(g.end)||g.end<0||g.end>100||!Number.isSafeInteger(g.throwIdx)||g.throwIdx<0||g.throwIdx>limit||!['r','y'].includes(g.hammer)||typeof g.over!=='boolean'||g.md!==(c.form==='md')||g.skins!==(c.form==='skins')||g.adv!==c.adv||g.base!==c.ends||g.spt!==limit/2||!Number.isSafeInteger(g.ends)||g.ends<c.ends||g.ends>101||!g.sc||!g.names||!Array.isArray(g.stones)||g.stones.length>18||n.st!==(g.over?'done':'play'))return 'invalid_game';
  if(!['r','y'].every(t=>Array.isArray(g.sc[t])&&g.sc[t].length<=g.end+1&&g.sc[t].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=8)&&typeof g.names[t]==='string'&&g.names[t].length<=40))return 'invalid_game';
  if(g.sc.r.length!==g.sc.y.length||g.sc.r.some((x,i)=>x>0&&g.sc.y[i]>0)||!g.stones.every(x=>x&&['r','y'].includes(x.team)&&Number.isSafeInteger(x.id)&&Number.isFinite(x.x)&&Number.isFinite(x.y)&&Math.abs(x.x)<100&&Math.abs(x.y)<10))return 'invalid_game';
  if(g.skins&&(!g.sk||!['r','y','pot'].every(k=>Number.isSafeInteger(g.sk[k])&&g.sk[k]>=0&&g.sk[k]<=102)))return 'invalid_game';
  if(old.st==='open')return uid!==old.host.uid&&n.seq===1&&n.st==='play'&&g.end===0&&g.throwIdx===0&&g.sc.r.length===0&&!g.ov&&!g.forf&&g.ends===c.ends?null:'invalid_join';
  if(!s)return 'permission_denied';
  if(old.st!=='play'||!p)return 'not_playing';
  const sameScore=JSON.stringify(g.sc)===JSON.stringify(p.sc)&&JSON.stringify(g.sk??null)===JSON.stringify(p.sk??null);
  if(g.names.r!==p.names.r||g.names.y!==p.names.y)return 'invalid_game';
  if(g.forf)return g.forf===s&&g.over&&g.end===p.end&&g.throwIdx===p.throwIdx&&sameScore?null:'invalid_forfeit';
  if(p.ov)return !g.over&&!g.ov&&g.end===p.end+1&&g.throwIdx===0&&g.hammer===p.hammer&&g.ends===p.ends&&sameScore?null:'invalid_end';
  const turn=p.throwIdx%2===0?(p.hammer==='r'?'y':'r'):p.hammer;
  if(s!==turn)return 'wrong_turn';
  if(g.end!==p.end||g.throwIdx!==p.throwIdx+1)return 'invalid_turn';
  if(g.throwIdx<limit)return !g.over&&!g.ov&&g.hammer===p.hammer&&g.ends===p.ends&&sameScore?null:'invalid_turn';
  if(!g.over&&!g.ov)return 'invalid_end';
  if(g.sc.r.length!==p.end+1||!['r','y'].every(t=>p.sc[t].every((x,i)=>g.sc[t][i]===x)))return 'invalid_score';
  const sc=scoreStones(g.stones),expectedHammer=sc.team?(sc.team==='r'?'y':'r'):g.md?(p.hammer==='r'?'y':'r'):p.hammer;
  if(g.sc.r[p.end] !== (sc.team==='r'?sc.n:0)||g.sc.y[p.end] !== (sc.team==='y'?sc.n:0)||g.hammer!==expectedHammer)return 'invalid_score';
  if(g.skins){const winner=sc.team&&(sc.team!==p.hammer||sc.n>=2)?sc.team:null;
    if(g.sk.r!==p.sk.r+(winner==='r'?p.sk.pot:0)||g.sk.y!==p.sk.y+(winner==='y'?p.sk.pot:0)||g.sk.pot!==(winner?1:p.sk.pot+1))return 'invalid_score';}
  const total=t=>g.skins?g.sk[t]:g.sc[t].reduce((a,b)=>a+b,0),tie=total('r')===total('y'),last=p.end>=p.ends-1;
  if(g.over!==(last&&!tie)||g.ends!==p.ends+(last&&tie?1:0))return 'invalid_end';
  return null;
}

export function canJoin(d,uid,accountId,elo){
 if(!d||d.v!==2||d.st!=='open'||d.host.uid===uid)return false;
 if(d.targetUid&&d.targetUid!==uid)return false;
 if(d.targetAccount&&d.targetAccount!==accountId)return false;
 if(d.host.accountId!=null&&d.host.accountId===accountId)return false;
 if(d.cfg.rated&&(!accountId||!d.host.accountId))return false;
 if(d.cfg.queue&&(!Number.isFinite(elo)||Math.abs(elo-d.host.elo)>200))return false;
 return true;
}

export function scoreStones(st){const h=st.map(s=>({team:s.team,d:Math.hypot(s.x-28.35,s.y)})).filter(s=>s.d<=1.829+0.145).sort((a,b)=>a.d-b.d);if(!h.length)return {team:null,n:0};let n=0;for(const s of h){if(s.team!==h[0].team)break;n++;}return {team:h[0].team,n};}

// A team carried in a seat: a name and four players with whole-number skills from 1 to 10. Both devices play with these
// numbers, and the Elo weighs them. null when an older page sent no team; undefined when what came is not a team.
export function teamOf(t){
 if(t===undefined||t===null)return null;
 const nm=v=>typeof v==='string'?v.replace(/[<>&"']/g,'').trim().slice(0,30):'',sk=v=>Number.isInteger(v)&&v>=1&&v<=10;
 if(typeof t!=='object'||Array.isArray(t)||!nm(t.name)||!Array.isArray(t.pl)||t.pl.length!==4||!t.pl.every(p=>p&&typeof p==='object'&&!Array.isArray(p)&&nm(p.n)&&sk(p.draw)&&sk(p.hit)&&sk(p.sweep)))return undefined;
 return {name:nm(t.name),id:typeof t.id==='string'?t.id.replace(/[^a-z_]/g,'').slice(0,20):'',career:t.career===true,pl:t.pl.map(p=>({n:nm(p.n),draw:p.draw,hit:p.hit,sweep:p.sweep}))};
}
// throwing strength: the mean of draw and takeout over the four players, the numbers that set how much their throws spread
export const teamThrow=t=>t&&Array.isArray(t.pl)&&t.pl.length?t.pl.reduce((a,p)=>a+(p.draw+p.hit)/2,0)/t.pl.length:null;
// How many Elo points red's team is worth over yellow's in a match of this length. ELO_PER_POINT comes from simulating
// ends between throwing strengths with the game's own shot choice and physics (tools/elo-teams):
// one point of throwing strength is worth this many Elo points, more in longer matches, where the better team's edge
// has more ends to show. Without both teams (an older page) the teams count for nothing.
export const ELO_PER_POINT={2:76,4:106,6:133,8:159};
export function eloEdge(tr,ty,ends){
 const a=teamThrow(tr),b=teamThrow(ty);if(a===null||b===null)return 0;
 const k=ELO_PER_POINT[ends]??ELO_PER_POINT[4];const x=k*(a-b);return Math.max(-400,Math.min(400,Math.sign(x)*Math.round(Math.abs(x)))); // rounded the same way for either colour
}
