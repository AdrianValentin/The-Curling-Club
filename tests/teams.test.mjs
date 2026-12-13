import test from 'node:test';
import assert from 'node:assert/strict';
import {teamOf,teamThrow,eloEdge,ELO_PER_POINT} from '../src/match-policy.mjs';
const P=(d,h,s,n='Spiller')=>({n,draw:d,hit:h,sweep:s});
const team=(over={})=>({name:'Granitholdet',id:'granit',pl:[P(7,5,6),P(6,7,6),P(6,6,5),P(7,7,2)],...over});

test('a team in a seat is kept with its four players and whole skills 1-10', () => {
  const t=teamOf(team());
  assert.equal(t.name,'Granitholdet');assert.equal(t.pl.length,4);assert.deepEqual(t.pl[0],P(7,5,6));assert.equal(t.career,false);
  assert.equal(teamOf(null),null);assert.equal(teamOf(undefined),null); // an older page sends none
});
test('names lose markup and are cut to 30 characters', () => {
  const t=teamOf(team({name:'<b>Karrierehold</b> & "venner"'+'x'.repeat(40),pl:[P(5,5,5,"O'Brien<script>"),P(5,5,5),P(5,5,5),P(5,5,5)]}));
  assert.ok(!/[<>&"']/.test(t.name)&&t.name.length<=30);assert.equal(t.pl[0].n,'OBrienscript');
});
test('anything that is not a team is refused', () => {
  for(const bad of [{},[],'granit',team({pl:[P(5,5,5)]}),team({name:''}),team({name:'<>'}),team({pl:[P(11,5,5),P(5,5,5),P(5,5,5),P(5,5,5)]}),
    team({pl:[P(0,5,5),P(5,5,5),P(5,5,5),P(5,5,5)]}),team({pl:[P(5.5,5,5),P(5,5,5),P(5,5,5),P(5,5,5)]}),team({pl:[P('7',5,5),P(5,5,5),P(5,5,5),P(5,5,5)]}),
    team({pl:[null,P(5,5,5),P(5,5,5),P(5,5,5)]}),team({pl:[P(5,5,5,''),P(5,5,5),P(5,5,5),P(5,5,5)]})])
    assert.equal(teamOf(bad),undefined,JSON.stringify(bad));
});
test('throwing strength is the mean of draw and takeout', () => {
  assert.equal(teamThrow(teamOf(team())),(6+6.5+6+7)/4);assert.equal(teamThrow(null),null);
});
test('the Elo edge is zero between equal teams, signed by who is stronger, and grows with the match length', () => {
  const a=teamOf(team()),b=teamOf(team({pl:[P(8,8,8),P(8,8,8),P(8,8,8),P(8,8,8)]}));
  for(const e of [2,4,6,8]){assert.equal(eloEdge(a,a,e),0);assert.equal(eloEdge(b,a,e),-eloEdge(a,b,e));assert.ok(eloEdge(b,a,e)>=0);}
  assert.ok(eloEdge(b,a,8)>=eloEdge(b,a,2));
  assert.equal(eloEdge(a,null,4),0);assert.equal(eloEdge(null,null,4),0); // an older page: teams don't count
  assert.ok(Object.values(ELO_PER_POINT).every(k=>k>=0&&k<=400));
});
test('the Elo table is what the saved simulations give, and the page uses the same table', async () => {
  const {load,fit}=await import('../tools/elo-teams/analyse.mjs');
  assert.deepEqual(Object.fromEntries(Object.entries(fit(load()).k).map(([e,k])=>[+e,k])),ELO_PER_POINT,'run node tools/elo-teams/analyse.mjs and copy its ELO_PER_POINT');
  const html=(await import('node:fs')).readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),m=/const ELO_PER_POINT=(\{[^}]*\});/.exec(html);
  assert.ok(m,'the page has its own copy of the table');assert.deepEqual(Function('return '+m[1])(),ELO_PER_POINT,'public/index.html and src/match-policy.mjs differ');
});
test('a stronger team gives a handicap matching the simulated win chance', () => {
  const a=teamOf(team({pl:[P(9,8,8),P(8,8,8),P(9,8,8),P(8,9,8)]})),b=teamOf(team({pl:[P(6,6,6),P(6,7,6),P(6,6,6),P(7,6,6)]}));
  const e=eloEdge(a,b,4),p=1/(1+Math.pow(10,-e/400));
  assert.equal(e,Math.round(106*(teamThrow(a)-teamThrow(b))));assert.equal(eloEdge(b,a,4),-e);assert.ok(p>0.75&&p<0.9,'about 4 of 5 for two points of throwing strength: '+p);
});
