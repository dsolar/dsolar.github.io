/* Dynasty laboratory. Amounts in $M. See rules.md for modeled rules and data limits. */
(function(root){
'use strict';
const Model=typeof module!=='undefined'?require('../nba/lib/model.js'):root.Model;
const AwardsLib=typeof module!=='undefined'?require('../nba/lib/awards.js'):root.Awards;
const copy=x=>JSON.parse(JSON.stringify(x));
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const rnd=x=>Math.round(x*100)/100;
// Cap growth is a setting (3%, 5% or 8% a year from 2027-28's $176M); configure() sets it from the save in play
// (5% a year through the season it was set in, then the new rate, so changing it never moves a season already under way)
const CAPG={slow:.03,normal:.05,fast:.08};let capRate=.05,capFrom=2027;
function configure(s){const st=s&&s.settings||{};capRate=CAPG[st.cap||'normal']??.05;capFrom=Number.isInteger(st.capFrom)?st.capFrom:2027;return s;}
function limits(year){const y0=Math.max(2027,Math.min(year,capFrom)),cap=176*Math.pow(1.05,y0-2027)*Math.pow(1+capRate,Math.max(0,year-y0)),scale=cap/164.961;return {cap,tax:200.428*scale,first:209.015*scale,second:221.686*scale,min:1.358*scale,bracket:6.064*scale,match:8.527*cap/154.647};}
// Game settings: how hard the other GMs bargain, and how much players change year to year
const DIFF={easy:{trade:-2,floor:.94},normal:{trade:2,floor:1},hard:{trade:6,floor:1.05}};
const diff=s=>DIFF[(s.settings&&s.settings.difficulty)||'normal']||DIFF.normal;
const GROWTH={steady:.6,normal:1,wild:1.7};
// how hard a miss lands with the owner, and the job security where he fires you
const PATIENCE={patient:{miss:.6,fire:8},normal:{miss:1,fire:15},demanding:{miss:1.5,fire:25}};
const patience=s=>PATIENCE[(s.settings&&s.settings.owner)||'normal']||PATIENCE.normal;
// injuries: off, fewer (half as many, a bit shorter) or normal
const injRate=s=>s.injuries==='off'?0:s.injuries==='fewer'?.5:1;
function roster(s,c){return s.players.filter(p=>p.team===c);}
function payroll(s,c){return sum(roster(s,c).map(p=>p.salary))+(s.teams[c].dead||0);}
function reserved(s,c){return sum(s.offers.filter(o=>o.bidder===c).map(o=>o.salary));}
function hardCap(s,c){return Math.min(s.teams[c].hardCap||Infinity,...s.offers.filter(o=>o.bidder===c&&o.route?.hard).map(o=>o.route.hard));}
function holds(s,c,exclude){return sum(s.players.filter(p=>!p.team&&p.rights===c&&p.id!==exclude).map(p=>p.hold||0));}
function capUsed(s,c,exclude){return payroll(s,c)+holds(s,c,exclude)+reserved(s,c)+Math.max(0,12-roster(s,c).length-s.offers.filter(o=>o.bidder===c).length)*limits(s.year).min;}
function tax(s,c,pay=payroll(s,c)){const l=limits(s.year),rep=(s.teams[c].taxHistory||[]).slice(-4).filter(Boolean).length>=3;let rem=Math.max(0,pay-l.tax),total=0,i=0;while(rem>0){const rate=([1,1.25,3.5,4.75][i]??(5.25+(i-4)*.5))+(rep?2:0);let n=Math.min(rem,l.bracket);total+=n*rate;rem-=n;i++;}return rnd(total);}
// Display rating, the same fixed scale as The 31st Franchise (impact in points per 100: MVP +6 is 95, All-NBA +4 is 90,
// All-Star +2 is 84, quality starter +1 is 80, average -0.9 is 72, bench -2 is 66, replacement -3 is 60)
const OVR_ANCH=[[-4.5,50],[-3,60],[-2,66],[-.9,72],[1,80],[2,84],[4,90],[6,95],[8,99]];
function display(p){const v=impact(p);if(v<=OVR_ANCH[0][0])return OVR_ANCH[0][1];for(let i=1;i<OVR_ANCH.length;i++){const [x0,y0]=OVR_ANCH[i-1],[x1,y1]=OVR_ANCH[i];if(v<=x1)return Math.round(y0+(y1-y0)*(v-x0)/(x1-x0));}return 99;}
function tier(p){const v=impact(p);return v>=6?'MVP level':v>=4?'All-NBA':v>=2?'All-Star':v>=1?'Quality starter':v>=-.9?'Average':v>=-2?'Bench':'Replacement';}
function impact(p){return Number.isFinite(p.o)&&Number.isFinite(p.d)?p.o+p.d:(p.ovr-70)/3.6;}
function modelPlayer(p){return {...p,o:Number.isFinite(p.o)?p.o:impact(p)*.6,d:Number.isFinite(p.d)?p.d:impact(p)*.4,pos:/G/.test(p.pos)?'G':p.pos==='C'?'B':'W'};}
// An expansion team's first season: nobody has played together and there are no systems yet. Teams with no continuity
// play about three points worse (the same year-one hit the 31st Franchise's report and Vegas line use).
const yearOne=(s,c)=>{const t=s.teams[c];return t&&t.expansion&&s.year===(t.since??2027)?3:0;};
function strength(s,c,available=()=>true){const ps=roster(s,c).filter(available).map(p=>{const m=modelPlayer(p);if(p.wantsOut)m.o-=.4;return m;});return Model.raw(ps,Model.autoRotation(ps).mins)-yearOne(s,c);}
function contractSchedule(p){return Array.from({length:p.years},(_,i)=>i===0?p.salary:(p.schedule[i-1]??p.salary));}
function minimum(s,p){const scale=limits(s.year).cap/164.961;return rnd([1.358,2.185,2.449,2.538,2.626,2.846,3.066,3.286,3.507,3.524,3.877][clamp(p.yos??p.age-20,0,10)]*scale);}
function maximum(s,p){return rnd(limits(s.year).cap*((p.yos??p.age-20)>=10?.35:(p.yos??p.age-20)>=7?.30:.25));}
function outlook(s,c){const r=roster(s,c),avg=sum(r.map(p=>p.age))/Math.max(1,r.length),power=strength(s,c);return power>6?'Contender':avg<26.5||power<0?'Rebuilding':'Playoff chase';}
function budget(s,c){const l=limits(s.year),t=s.teams[c],goal=outlook(s,c),win=c===s.user&&s.plan&&s.plan.kind==='win'&&planYear(s);return t.spend==='tax' ? l.tax-.1 : t.spend==='all-in'&&(goal==='Contender'||win)?l.second+l.cap*.06:l.second-.1;}
function financial(s,c){const l=limits(s.year),p=payroll(s,c);return p>l.second?'Second apron':p>l.first?'First apron':p>l.tax?'Taxpayer':p>l.cap?'Over cap':'Cap space';}
function log(s,msg){s.log.unshift({year:s.year,day:s.day,text:msg});s.log=s.log.slice(0,150);}
// What teams actually pay: the impact-based value (the 31st Franchise's), discounted for a player who plays little (down
// to 55% under 15 minutes) and blended a quarter of the way toward what his scoring and minutes earn on the market
// (1.1 x points + .25 x minutes - 4, in $M). A high-impact backup is worth less than a starter with the same rating.
function roleMarket(mv,ppg,mpg,gp){if(!mpg||(gp||0)<10)return mv;const mf=clamp(mpg/28,.55,1),role=Math.max(0,1.1*(ppg||0)+.25*mpg-4);return .75*mv*mf+.25*role;}
// Saves started before the market used minutes and scoring get it once, from the same player data
function migrate(s,data){
 if((s.marketV||1)>=3||!Array.isArray(data))return s;
 if((s.marketV||1)<2){const raw=new Map(data.map(r=>[r.key||r.id||r.t+'|'+r.n,r]));
 for(const p of s.players){const r=raw.get(p.id);if(!r||!r.mv||p.rookie)continue;const f=roleMarket(r.mv,r.ppg,r.mpg,r.gp)/r.mv;if(f<1)p.market=Math.max(minimum(s,p),rnd(p.market*f));}
 }
 // v3: a 2027 save still in its first offseason gets the pool's restricted free agents on the market (see seed)
 if(s.year===2027&&s.phase==='offseason'){
  const yrs0=new Set(data.filter(r=>r.st==='rfa'&&!r.yrs).map(r=>r.key||r.id||r.t+'|'+r.n));let n=0;
  for(const p of s.players)if(p.team&&s.teams[p.team]&&!s.teams[p.team].expansion&&p.rfaEligible&&yrs0.has(p.id)&&p.origin===p.team&&p.years===1){p.rights=p.team;p.team=null;p.rfa=true;p.lastSalary=clamp(rnd(p.market*.45),minimum(s,p),12);p.hold=rnd(p.lastSalary*1.25);p.salary=p.lastSalary;p.years=0;p.schedule=[];p.tenure=4;n++;}
  if(n){qualifyAll(s);log(s,`${n} restricted free agents reached the market with their teams holding the right to match.`);}
 }
 s.marketV=3;return s;
}
function migrateTrim(s){trimHistory(s);
 // saves from before scouting: open the class that's next (no hidden reports for a class already made)
 if(!s.scout&&DD()){const y=draftOn(s)?s.year:s.year+1;if(s.draft&&s.draft.year===y)s.scout={year:y,seen:{},left:SCOUT_N};else openScouting(s,y);}
 return s;}
function normalize(p,team){const r36=p.ppg!=null&&p.mpg>=10&&(p.gp||0)>=10&&Number.isFinite(p.o)?{pts:Math.round(p.ppg*360/p.mpg)/10,reb:Math.round((p.rpg||0)*360/p.mpg)/10,ast:Math.round((p.apg||0)*360/p.mpg)/10,o:p.o,d:p.d,m:p.mpg,g:p.gp}:undefined;return withContract(p,{r36,id:p.key||p.id||p.t+'|'+p.n,name:p.n||p.name,team,origin:p.t,age:p.age||25,pos:p.bpos||p.pos||'SF',ovr:Number.isFinite(p.o)&&Number.isFinite(p.d)?Model.ovr(p):p.ovr||65,potential:p.pot!=null?clamp(Math.round(70+3.6*p.pot),35,99):p.potr||p.ovr||65,o:p.o,d:p.d,h:clamp(p.h??.85,.4,.96),yos:p.yos??Math.max(0,(p.age||25)-20),salary:+p.s||2.6,years:Math.max(1,p.yrs||1),schedule:[p.s28,p.s29].filter(v=>v!=null),market:Math.max(2.6,roleMarket(p.mv||p.s||2.6,p.ppg,p.mpg,p.gp)),rights:null,tenure:0,rfaEligible:p.st==='rfa',twoWay:p.st==='tw',newUntil:0});}
// The NBA hub's contract feed (via draftdata.js) has deals past 2029-30 and every player and team option. It's used when
// its 2027-28 salary is the one the 31st Franchise has (a deal signed in that game's free agency is left alone).
function withContract(raw,p){
 const d=DD(),c=d&&d.contracts&&!raw.signed?d.contracts[p.name]:null;if(!c)return p;
 if(c.sal.length>p.years){p.years=c.sal.length;p.schedule=c.sal.slice(1);}
 const opt={};for(const [y,k] of Object.entries(c.opt||{}))if(+y>=2027&&+y<2027+p.years)opt[y]=k;
 if(Object.keys(opt).length)p.opt=opt;
 // a young player with team options left is on his rookie-scale deal: extension-eligible in its last year, then restricted
 if(Object.values(c.opt||{}).includes('TO')&&p.age<=24){p.rookieScale=true;p.rfaEligible=true;}
 return p;
}
function seed(data,names,expansion){
 const teams={};Object.keys(names).forEach(c=>{teams[c]={name:names[c],spend:'apron',dead:0,assets:[],taxHistory:[]};});
 const players=data.map(p=>normalize(p,p.st==='ufa'?null:p.t));
 const s={marketV:3,modelVersion:2,injuries:'normal',version:1,year:2027,day:0,phase:'offseason',user:Object.keys(names)[0],teams,players,offers:[],log:[],history:[],seed:4137};
 Object.keys(teams).forEach(c=>{const state=outlook(s,c);teams[c].spend=state==='Rebuilding'?'tax':state==='Contender'&&strength(s,c)>12?'all-in':'apron';});
 players.forEach(p=>{if(p.twoWay){p.team=null;p.rfaEligible=false;} if(p.team){p.tenure=2;} });
 initPicks(s);
 if(expansion){
  s.user=expansion.user;const ids=new Set();
  for(const [code,t] of Object.entries(expansion.teams)){
   teams[code]={name:t.name,spend:'tax',expansion:true,since:2027,dead:0,assets:copy(t.assets||[]),taxHistory:[],depth:copy(t.depth),coach:t.coach};
   for(const raw of t.roster){const p=normalize(raw,code),i=players.findIndex(x=>x.id===p.id);p.expDraft=!raw.signed;p.tenure=raw.signed?1:2;
    // a two-way player drafted onto a standard minimum deal; when it runs out he's a restricted free agent
    if(raw.st==='tw'){p.twoWay=false;p.rfaEligible=true;} if(i>=0)players[i]=p;else players.push(p);ids.add(p.id);}
   for(const id of t.waived||[]){const p=players.find(x=>x.id===id);if(p&&!ids.has(id))p.team=null;}
   // Picks collected on draft day (dumps, pass deals, shields) now belong to the expansion team
   for(const a of t.assets||[])if(!a.cash&&a.round&&a.nba)s.picks[`${a.year}-${a.round}-${a.nba}`]=code;
  }
  if(expansion.stage==='drafted'){
   // Straight from the expansion draft: the 2027 offseason starts here, with the NBA draft and then free agency.
   // Last season's teams hold their free agents' rights and cap holds.
   for(const p of players)if(!p.team&&!p.twoWay&&p.origin&&teams[p.origin]&&!ids.has(p.id)){p.rights=p.origin;p.hold=rnd(p.salary*1.5);p.lastSalary=p.salary;p.tenure=3;}
   // The pool's restricted free agents (unsigned, no years left) were held on their teams; here they reach the market:
   // their team keeps their rights, and a qualifying offer (decided now, by the computer GMs' rule) lets it match
   const yrs0=new Set(data.filter(r=>r.st==='rfa'&&!r.yrs).map(r=>r.key||r.id||r.t+'|'+r.n));
   for(const p of players)if(p.team&&!teams[p.team].expansion&&p.rfaEligible&&yrs0.has(p.id)){p.rights=p.team;p.team=null;p.rfa=true;p.lastSalary=clamp(rnd(p.market*.45),minimum(s,p),12);p.hold=rnd(p.lastSalary*1.25);p.salary=p.lastSalary;p.years=0;p.schedule=[];p.tenure=4;}
   qualifyAll(s);
   decideOptions(s);aiResign(s);aiRookieExt(s);makeDraft(s,2027);
   const ex=s.draft?s.draft.order.filter(x=>teams[x.owner]&&teams[x.owner].expansion):[],at=c=>ex.filter(x=>x.owner===c).map(x=>'No. '+x.slot).join(' and ');
   log(s,`The expansion draft is done. Next: the 2027 NBA draft${ex.length?', where '+[...new Set(ex.map(x=>x.owner))].map(c=>`${teams[c].name.split(' ').slice(0,-1).join(' ')} picks ${at(c)}`).join(' and '):''}, then free agency against all 30 NBA teams.`);
   return s;
  }
  // The draft game only signs free agents for the expansion teams. Run the 2027 market for the 30 NBA teams here,
  // so Dynasty opens on the 2028 offseason with full rosters and only the 2028 class on the market.
  if(makeDraft(s,2027))draftSim(s,true,true);   // the 2027 NBA draft already happened; it's filled in here
  market2027(s,new Set(Object.keys(expansion.teams)));
  s.history.push({year:2027,records:copy(expansion.results||{}),playoffs:expansion.playoffs||null,note:'Expansion season imported'});
  log(s,'Imported expansion rosters, contracts, picks, depth charts and season records.');
  s.phase='results';rollover(s);
 }else{ s.user='BOS';decideOptions(s);aiRookieExt(s);log(s,'Sandbox starts from the expansion game’s projected 2027 player pool. Ownership budgets and contract rights are modeled assumptions.'); }
 return s;
}
// Before the market opens, each computer-run team re-signs its own free agents worth keeping, best first, within its
// ownership target (with Bird rights it can go over the cap to do it)
// Computer teams extend their best young players in the last year of a rookie-scale deal, before they reach restricted
// free agency: anyone rated 76+, or 72+ with a ceiling of 82+. Five years if he's 23 or younger, else four.
function aiRookieExt(s){
 for(const p of s.players){
  if(!p.team||p.team===s.user||!p.rookieScale||p.years!==1)continue;
  const r=display(p);if(!(r>=76||r>=72&&ceilOf(p)>=82))continue;
  const y=p.age<=23?5:4,sal=extAsk(s,p,y);
  p.schedule=p.schedule.concat(Array.from({length:y},()=>sal));p.years+=y;p.rfaEligible=false;p.rookieScale=false;p.extStart=s.year+1;
  if(r>=80)log(s,`The ${s.teams[p.team].name} signed ${p.name} to a rookie extension: ${y} years at $${sal.toFixed(1)}M a year.`);
 }
}
function aiResign(s){
 for(const c of Object.keys(s.teams)){
  if(c===s.user)continue;
  const mine=s.players.filter(p=>!p.team&&p.rights===c&&!p.twoWay).sort((a,b)=>b.ovr-a.ovr);
  for(const p of mine){
   if(roster(s,c).length>=15)break;
   if(p.rfa&&p.qoMade&&display(p)<80)continue;
   const salary=ask(s,p,c),years=p.age<28?3:p.age<32?2:1,keep=p.ovr>=70||roster(s,c).length<10;
   if(!keep||payroll(s,c)+salary>budget(s,c))continue;
   p.team=c;p.salary=salary;p.years=years;p.schedule=offerSchedule(s,p,salary,years).slice(1);p.rights=null;p.hold=0;p.rfa=false;p.rfaEligible=false;p.newUntil=s.day+90;
  }
 }
}
// Fill a roster to 14 with the best free agents who'll sign for the minimum (one year, the minimum exception works
// over the cap); if there aren't enough, a replacement-level player
function autofill(s,c){
 if(s.phase!=='offseason')return {ok:false,why:'Free agency is closed.'};
 const added=[],tried=new Set();
 while(roster(s,c).length+s.offers.filter(o=>o.bidder===c).length<14){
  const p=s.players.filter(x=>!x.team&&!x.twoWay&&!tried.has(x.id)&&!(x.rfa&&x.rights&&x.rights!==c)&&!s.offers.some(o=>o.player===x.id)&&ask(s,x,c)<=minimum(s,x)+.01).sort((a,b)=>impact(b)-impact(a))[0];
  if(p){tried.add(p.id);const r=sign(s,c,p.id,minimum(s,p),1);if(r.ok)added.push(p.name);continue;}
  const i=s.players.length;s.players.push({id:`replacement-${s.year}-${i}`,name:`Replacement ${i}`,team:c,age:25,pos:['PG','SG','SF','PF','C'][i%5],ovr:60,o:-1.7,d:-1.1,h:.85,yos:3,potential:62,salary:minimum(s,{yos:3}),years:1,schedule:[],market:limits(s.year).min,tenure:0,rights:null,newUntil:0});added.push('a replacement player');
 }
 return {ok:true,why:added.length?`Signed ${added.length} at the minimum: ${added.join(', ')}.`:'Your roster already has 14.'};
}
function market2027(s,skip){
 const codes=Object.keys(s.teams).filter(c=>!skip.has(c)),signed=[];
 const fas=()=>s.players.filter(p=>!p.team&&!p.twoWay).sort((a,b)=>b.ovr-a.ovr);
 const place=(p,c,salary)=>{const years=salary<=minimum(s,p)+.01?1:p.age<28?3:p.age<32?2:1;p.team=c;p.salary=salary;p.years=years;p.schedule=offerSchedule(s,p,salary,years).slice(1);p.rights=null;p.hold=0;p.rfa=false;p.rfaEligible=false;p.tenure=0;p.newUntil=0;signed.push({p,c,salary,years});};
 // Real deals first: the best players go to the team with the most room under its ownership target that wants him
 for(const p of fas()){
  const fits=codes.filter(c=>roster(s,c).length<15).map(c=>({c,sal:ask(s,p,c),room:budget(s,c)-payroll(s,c)})).filter(x=>x.sal<=x.room&&(payroll(s,x.c)+x.sal<=limits(s.year).cap||x.sal<=limits(s.year).cap*.0555*(x.room>0?1:0)||p.ovr>=74));
  if(!fits.length)continue;
  fits.sort((a,b)=>(roster(s,a.c).length-roster(s,b.c).length)||(b.room-a.room));
  place(p,fits[0].c,fits[0].sal);
 }
 // Then every team fills to 14 with the best players left, at the minimum
 for(const c of codes){while(roster(s,c).length<14){const p=fas()[0];if(!p)break;place(p,c,minimum(s,p));}}
 const big=signed.filter(x=>x.salary>minimum(s,x.p)+.01).sort((a,b)=>b.salary-a.salary).slice(0,4);
 log(s,`Free agency: NBA teams signed ${signed.length} players.${big.length?' Biggest deals: '+big.map(x=>`${x.p.name} to ${s.teams[x.c].name} ($${x.salary.toFixed(1)}M a year)`).join(', ')+'.':''}`);
 return signed;
}
// ===================== The draft =====================
// Draft classes, real pick owners and slot values come from draftdata.js (built from the Big Board and the NBA hub).
// Without it (the node tests), there's no draft and everything else works as before.
const DD=()=>typeof DRAFTDATA!=='undefined'?DRAFTDATA:(root&&root.DRAFTDATA)||null;
const FIRSTN=['Jalen','Malik','Darius','Isaiah','Cam','Jaylen','Kobe','Tre','Marcus','Elijah','Jordan','Xavier','Andre','Devin','Kendall','Tyrese','Miles','Josiah','Amari','Caleb','Dylan','Noah','Luka','Nikola','Mateo','Jonas','Tariq','Omari','Bryce','Khalil','Zion','Ayo','Moses','Rasheed','Theo','Dante','Kai','Ezra','Silas','Rocco'];
const LASTN=['Carter','Mitchell','Brooks','Hayes','Robinson','Coleman','Bennett','Ellis','Fleming','Grant','Holloway','Jenkins','Keller','Lawson','Monroe','Nash','Okafor','Petrovic','Quinn','Reyes','Sampson','Turner','Underwood','Vasquez','Whitfield','Young','Adeyemi','Barrett','Caldwell','Diallo','Everett','Fofana','Gibbs','Horvat','Ingram','Jovic','Kamara','Lindqvist','Mensah','Novak','Ortega','Pierce','Rhodes','Sesay','Toure','Valdez','Webb','Zubac','Abara','Bozic'];
function pickOwner(s,y,r,orig){return (s.picks&&s.picks[`${y}-${r}-${orig}`])||orig;}
function initPicks(s){const d=DD();s.picks={};if(d)for(const [k,v] of Object.entries(d.owners))s.picks[k]=v;}
// What a prospect projects to be, from his spot on the consensus board: rookies start well below average
const rookieNow=rank=>Math.max(-4.5,-1.3-.055*(rank-1));
const rookieCeil=rank=>rookieNow(rank)+3.6-.045*rank;
function prospectsFor(s,y){
 const d=DD(),taken=new Set(s.players.map(p=>p.name)),real=(d&&d.classes[y])||[];
 const out=real.filter(p=>!taken.has(p.n)).map((p,i)=>({id:`${y}-${i}`,n:p.n,pos:p.pos,age:p.age,rank:p.rank,school:p.school,ht:p.ht,real:true}));
 // Later classes (and anything past the real board) are invented, ranked after the real names
 let i=out.length;while(out.length<70){const n=`${FIRSTN[Math.floor(random(s)*FIRSTN.length)]} ${LASTN[Math.floor(random(s)*LASTN.length)]}`;if(taken.has(n)||out.some(p=>p.n===n))continue;out.push({id:`${y}-${i++}`,n,pos:['PG','SG','SF','PF','C'][Math.floor(random(s)*5)],age:19+Math.floor(random(s)*4),rank:out.length+1,school:'',real:false});}
 out.sort((a,b)=>a.rank-b.rank).forEach((p,i)=>p.rank=i+1);
 // What each one really is, hidden: how far he beats or misses his board spot now (tn) and at his peak (tp).
 // Scouting him shows it; the other teams' scouts see some of it.
 const g=()=>clamp(Model.gauss(()=>random(s)),-2.5,2.5);for(const p of out){p.tn=Math.round(g()*100)/100;p.tp=Math.round(g()*100)/100;}
 return out;
}
// ===================== Scouting =====================
// Twelve visits a class. Each visit on a prospect narrows his range (three visits and you know him). The class opens as
// soon as the last draft ends, so you can scout all season.
const SCOUT_N=12,SCOUT_K=[0,.55,.85,1],SCOUT_W=[[1.1,2.2],[.7,1.4],[.35,.7],[0,0]];
const trueNow=p=>Math.max(-4.5,rookieNow(p.rank)+(p.tn||0)*.6),trueCeil=p=>Math.max(trueNow(p)+.3,rookieCeil(p.rank)+(p.tp||0));
function openScouting(s,y){if(s.scout&&s.scout.year===y)return s.scout;s.scout={year:y,seen:{},left:SCOUT_N};if(!(s.draft&&s.draft.year===y))s.scout.cls=prospectsFor(s,y);return s.scout;}
function scoutClass(s){const sc=s.scout;if(!sc)return null;if(s.draft&&s.draft.year===sc.year)return s.draft.cls;return sc.cls||null;}
function scoutView(s,p){
 const sc=s.scout,L=sc&&String(p.id).startsWith(sc.year+'-')?(sc.seen[p.id]||0):0,k=Number.isFinite(p.tp)?SCOUT_K[L]:0;
 const n0=rookieNow(p.rank),c0=rookieCeil(p.rank),n=n0+k*(trueNow(p)-n0),c=c0+k*(trueCeil(p)-c0),[wn,wc]=SCOUT_W[Number.isFinite(p.tp)?L:0],r=v=>display({o:v,d:0}),diff=c-c0;
 return {level:L,now:[r(n-wn),r(n+wn)],ceil:[r(c-wc),r(Math.min(c+wc,c0+4.5))],mid:{now:r(n),ceil:r(c)},score:.45*n+.55*c-.001*p.rank,
  take:L===0?'':diff>=.6?'Better than his board spot':diff<=-.6?'Worse than his board spot':'About where the board has him',flag:L>=2&&diff>=1.2?'Sleeper':L>=2&&diff<=-1.2?'Red flag':''};
}
function scout(s,pid){
 const sc=s.scout,cls=scoutClass(s);if(!sc||!cls)return {ok:false,why:'No draft class to scout right now.'};
 const p=cls.find(x=>x.id===pid);if(!p)return {ok:false,why:'He is not in this class.'};
 if(s.draft&&s.draft.year===sc.year&&s.draft.made.some(m=>m.pid===pid))return {ok:false,why:'He has already been drafted.'};
 const L=sc.seen[pid]||0;if(L>=3)return {ok:false,why:`You know all there is to know about ${p.n}.`};if(sc.left<=0)return {ok:false,why:`Your scouts are out of visits for the ${sc.year} class.`};
 sc.seen[pid]=L+1;sc.left--;const v=scoutView(s,p);
 return {ok:true,why:`${p.n}: ${v.take.toLowerCase()}${v.flag?` (${v.flag.toLowerCase()})`:''}. Ceiling ${v.ceil[0]===v.ceil[1]?v.ceil[0]:v.ceil[0]+'-'+v.ceil[1]}. ${sc.left} visit${sc.left===1?'':'s'} left.`};
}
// The best one left by what your scouts know (his board spot when they haven't seen him)
function bestScouted(s){return draftAvail(s).map(p=>({p,v:scoutView(s,p).score})).sort((a,b)=>b.v-a.v)[0]?.p;}
const LOTTO=[140,140,140,125,105,90,75,60,45,30,20,15,10,5,5,5,5,5];
function makeDraft(s,y){
 const d=DD();if(!d)return null;
 const codes=Object.keys(s.teams),exp=codes.filter(c=>s.teams[c].expansion);let order=[],lottery=null;
 if(y===2027&&d.order2027){
  // The projected 2027 order, with Las Vegas 4th and Seattle 5th in round one (the league's Dec. 17 proposal)
  const r1=d.order2027.filter(x=>x[1]===1).map(x=>({round:1,orig:x[3],owner:x[2]})),r2=d.order2027.filter(x=>x[1]===2).map(x=>({round:2,orig:x[3],owner:x[2]}));
  if(exp.includes('LV'))r1.splice(3,0,{round:1,orig:'LV',owner:'LV'});if(exp.includes('SEA'))r1.splice(exp.includes('LV')?4:3,0,{round:1,orig:'SEA',owner:'SEA'});
  // and the same spots in round two, the way past expansion teams got a second-rounder too
  if(exp.includes('LV'))r2.splice(3,0,{round:2,orig:'LV',owner:'LV'});if(exp.includes('SEA'))r2.splice(exp.includes('LV')?4:3,0,{round:2,orig:'SEA',owner:'SEA'});
  order=r1.concat(r2);
 }else{
  const h=s.history.at(-1);if(!h)return null;
  const rec=c=>h.records[c]||{w:41,l:41},inPo=c=>!!(h.playoffs&&h.playoffs.seeds.includes(c));
  const asc=codes.slice().sort((a,b)=>rec(a).w-rec(b).w||random(s)-.5);
  const lot=h.playoffs?asc.filter(c=>!inPo(c)):asc.slice(0,Math.max(0,codes.length-16)),rest=asc.filter(c=>!lot.includes(c));
  // Lottery: the four top picks are drawn, weighted toward the worst records; everyone else keeps record order
  const pool=lot.map((c,i)=>({c,w:LOTTO[i]||5,from:i+1})),won=[];
  for(let k=0;k<Math.min(4,pool.length);k++){const tot=pool.reduce((a,x)=>a+x.w,0);let r=random(s)*tot,j=0;while(r>pool[j].w){r-=pool[j].w;j++;}won.push(pool.splice(j,1)[0]);}
  const first=won.map(x=>x.c).concat(pool.map(x=>x.c),rest);
  lottery=won.map((x,i)=>({c:x.c,to:i+1,from:x.from}));
  order=first.map(c=>({round:1,orig:c})).concat(asc.map(c=>({round:2,orig:c})));
  order.forEach(x=>x.owner=pickOwner(s,y,x.round,x.orig));
 }
 order.forEach((x,i)=>x.slot=i+1);
 const taken=new Set(s.players.map(p=>p.name)),pre=s.scout&&s.scout.year===y&&s.scout.cls;
 s.draft={year:y,order,made:[],cls:pre?pre.filter(p=>!taken.has(p.n)):prospectsFor(s,y),lottery};
 if(pre)delete s.scout.cls;else if(!s.scout||s.scout.year!==y)s.scout={year:y,seen:{},left:SCOUT_N};
 return s.draft;
}
const draftOn=s=>!!(s.draft&&s.draft.year===s.year&&s.draft.made.length<s.draft.order.length);
const onClock=s=>draftOn(s)?s.draft.order[s.draft.made.length]:null;
function draftAvail(s){const t=new Set(s.draft.made.map(m=>m.pid));return s.draft.cls.filter(p=>!t.has(p.id));}
const rookiePos=p=>{const t=String(p.pos||'SF').split(/[-/]/)[0];return ({G:'PG',F:'SF',W:'SF',B:'C'})[t]||(['PG','SG','SF','PF','C'].includes(t)?t:'SF');};
function makeRookie(s,pr,slot,round,team,y){
 const noise=()=>Model.gauss(()=>random(s));
 const known=Number.isFinite(pr.tp),now=known?trueNow(pr):Math.max(-4.5,rookieNow(pr.rank)+noise()*.45),pot=known?trueCeil(pr):Math.max(now+.3,rookieCeil(pr.rank)+noise()*.8),l=limits(y);
 const r1=round===1,salary=r1?rnd(l.cap*.078*Math.pow(.952,slot-1)):minimum(s,{yos:0}),years=r1?4:2;
 const p={id:`draft-${y}-${slot}-${pr.n}`,name:pr.n,team,origin:team,age:Math.round(pr.age||20),pos:rookiePos(pr),o:now*.55,d:now*.45,h:.9,yos:0,salary,years,
  schedule:Array.from({length:years-1},(_,i)=>rnd(salary*Math.pow(1.05,i+1))),market:Math.max(salary,l.min),rights:null,tenure:0,rfaEligible:r1,rookieScale:r1,twoWay:false,newUntil:s.day+90,
  rookie:{year:y,slot,round},joined:{team,year:y},school:pr.school||'',ngUntil:r1?undefined:y};
 p.ovr=Model.ovr(p);p.potential=clamp(Math.round(70+3.6*pot),35,99);
 s.players.push(p);return p;
}
function draftPick(s,pid){
 const x=onClock(s);if(!x)return {ok:false,why:'No pick on the clock.'};
 const pr=draftAvail(s).find(p=>p.id===pid);if(!pr)return {ok:false,why:'He has already been drafted.'};
 const pl=makeRookie(s,pr,x.slot,x.round,x.owner,s.draft.year);
 s.draft.made.push({slot:x.slot,round:x.round,owner:x.owner,orig:x.orig,pid,player:pl.id,name:pr.n});
 if(x.owner===s.user||x.slot===1)log(s,`Draft, No. ${x.slot}: the ${s.teams[x.owner].name} took ${pr.n}${pr.school?' ('+pr.school+')':''}.`);
 if(!draftOn(s)){log(s,`The ${s.draft.year} draft is done. Free agency is open.`);openScouting(s,s.draft.year+1);}
 return {ok:true,why:`${pr.n} joins the ${s.teams[x.owner].name.split(' ').pop()}.`};
}
function aiDraftChoice(s){const av=draftAvail(s);return av.map(p=>({p,v:-p.rank+Model.gauss(()=>random(s))*2.2+(Number.isFinite(p.tp)?1.3*(p.tp+.4*p.tn):0)})).sort((a,b)=>b.v-a.v)[0].p;}
// The computer picks until it's your turn (or to the end with all=true; your picks too when auto=true)
function draftSim(s,all,auto){
 let n=0;while(draftOn(s)){const x=onClock(s);if(x.owner===s.user&&!auto){if(!all||n>200)break;}
  draftPick(s,(x.owner===s.user?bestScouted(s):aiDraftChoice(s)).id);n++;}
 return {ok:true,why:draftOn(s)?`You're on the clock at No. ${onClock(s).slot}.`:'The draft is done.'};
}
function ownedPicks(s,c){
 const out=[],codes=Object.keys(s.teams);
 for(let y=s.year;y<=s.year+6;y++)for(const r of [1,2])for(const o of codes){if(y===s.year&&s.draft&&s.draft.year===y&&!draftOn(s))continue;if(pickOwner(s,y,r,o)===c)out.push({year:y,round:r,orig:o});}
 return out;
}
// ===================== Options, qualifying offers, draft-day trades =====================
// Player and team options come due at the start of the offseason for that season. A player opts out when he'd get more
// on the market; a computer GM picks up a team option when the player is worth about his salary, and a young player's
// (a rookie-scale deal) unless he hasn't shown he belongs.
// Your team options wait for you. Declining a team option makes him an unrestricted free agent; a player who opts out
// leaves you his Bird rights and a cap hold.
const optKind=(s,p)=>p.opt&&p.opt[s.year];
function endContract(s,p,k){const c=p.team;p.team=null;p.years=0;p.schedule=[];p.opt=null;p.rfa=false;p.qoMade=false;p.lastSalary=p.salary;
 if(k==='PO'){p.rights=c;p.hold=rnd(p.salary*1.5);}else{p.rights=null;p.hold=0;}}
function decideOptions(s){
 s.options=[];
 for(const p of s.players){
  if(!p.opt)continue;for(const y of Object.keys(p.opt))if(+y<s.year)delete p.opt[y];
  const k=optKind(s,p);if(!k||!p.team){if(p.opt&&!Object.keys(p.opt).length)p.opt=null;continue;}
  if(k==='TO'&&p.team===s.user){s.options.push({player:p.id,kind:'TO',salary:p.salary});continue;}
  const worth=Math.min(p.market,maximum(s,p)),c=p.team,leave=k==='PO'?worth>=p.salary*1.2&&worth-p.salary>=3&&p.age<32:!(p.market>=p.salary*.85||p.age<=23||p.age<=25&&(p.ovr>=62||p.potential>=70));
  delete p.opt[s.year];if(!Object.keys(p.opt).length)p.opt=null;
  if(leave)endContract(s,p,k);
  if(c===s.user)log(s,k==='PO'?(leave?`${p.name} opted out of his $${p.salary.toFixed(1)}M player option. You hold his Bird rights.`:`${p.name} opted in: $${p.salary.toFixed(1)}M this season.`):'');
  else if(leave&&p.ovr>=74)log(s,k==='PO'?`${p.name} opted out of his deal with the ${s.teams[c].name}.`:`The ${s.teams[c].name} declined ${p.name}'s team option. He's a free agent.`);
 }
 s.log=s.log.filter(x=>x.text);
}
function optionDecide(s,id,pick){
 const o=(s.options||[]).find(x=>x.player===id),p=s.players.find(x=>x.id===id);
 if(!o||!p||p.team!==s.user)return {ok:false,why:'No option to decide.'};
 s.options=s.options.filter(x=>x!==o);
 if(pick){delete p.opt[s.year];if(!Object.keys(p.opt).length)p.opt=null;log(s,`You picked up ${p.name}'s team option: $${p.salary.toFixed(1)}M this season.`);return {ok:true,why:`${p.name}'s option is picked up.`};}
 endContract(s,p,'TO');log(s,`You declined ${p.name}'s team option. He's an unrestricted free agent.`);return {ok:true,why:`${p.name} is a free agent. His $${p.lastSalary.toFixed(1)}M is off your books.`};
}
// A qualifying offer keeps a player restricted (you can match any offer sheet) and, if nobody signs him, he can take it:
// one year at 125% of his last salary, at least the minimum plus a little. Without one he's unrestricted.
const qoAmount=(s,p)=>rnd(Math.max((p.lastSalary||p.salary)*1.25,minimum(s,p)+.3));
function qualifyAll(s){
 for(const p of s.players){
  if(p.team||!p.rfa||!p.rights||p.qoAsked===s.year)continue;
  p.qo=qoAmount(s,p);p.qoAsked=s.year;p.qoMade=false;
  if(p.rights===s.user){p.qoPending=true;continue;}
  if(p.ovr>=68||p.age<=24&&p.potential>=72)p.qoMade=true;else p.rfa=false;
 }
}
function qualify(s,id,yes){
 const p=s.players.find(x=>x.id===id);if(!p||p.team||p.rights!==s.user||!p.qoPending)return {ok:false,why:'No qualifying offer to decide.'};
 p.qoPending=false;
 if(yes){p.qoMade=true;log(s,`You extended ${p.name} a $${p.qo.toFixed(1)}M qualifying offer. He's a restricted free agent.`);return {ok:true,why:`${p.name} is restricted: you can match any offer sheet.`};}
 p.rfa=false;p.qoMade=false;log(s,`You didn't qualify ${p.name}. He's an unrestricted free agent; you keep his rights for now.`);return {ok:true,why:`${p.name} is unrestricted.`};
}
function qualifyEvery(s,yes){const ps=s.players.filter(p=>p.qoPending&&p.rights===s.user&&!p.team);ps.forEach(p=>qualify(s,p.id,yes));return {ok:true,why:yes?`Qualified all ${ps.length}: they're restricted free agents.`:`Let all ${ps.length} go: they're unrestricted free agents.`};}
function waiting(s){
 s.options=(s.options||[]).filter(o=>{const p=s.players.find(x=>x.id===o.player);return p&&p.team===s.user&&optKind(s,p)==='TO';});
 if(s.options.length)return 'Decide your team options first.';
 if(s.players.some(p=>p.qoPending&&p.rights===s.user&&!p.team))return 'Decide your qualifying offers first.';
 return null;
}
// On the clock, teams picking later call to move up: their pick plus a future pick for yours, about 5-25% over the
// value gap on the NBA hub's pick curve. Each names the prospect it's after (the best one left).
function draftOffers(s){
 const x=onClock(s);if(!x||x.owner!==s.user)return [];
 const d=s.draft;if(d.td&&d.td.slot===x.slot)return d.td.offers.filter(o=>!o.gone);
 const curve=(DD()&&DD().curve)||[],V=slot=>(curve[Math.min(59,slot-1)]??0)*.8;
 const later=d.order.slice(d.made.length+1).filter(o=>o.owner!==s.user&&o.round===x.round&&o.slot>=x.slot+2&&o.slot<=x.slot+12);
 for(let i=later.length-1;i>0;i--){const j=Math.floor(random(s)*(i+1));[later[i],later[j]]=[later[j],later[i]];}
 const target=draftAvail(s)[0],offers=[],seen=new Set();
 for(const o of later){
  if(offers.length>=3)break;if(seen.has(o.owner))continue;seen.add(o.owner);
  const gap=V(x.slot)-V(o.slot);if(gap<=.2)continue;
  const fut=ownedPicks(s,o.owner).filter(p=>p.year>s.year).map(p=>{const key=`${p.year}-${p.round}-${p.orig}`;return {key,v:pickValue(s,s.user,key)};}).sort((a,b)=>a.v-b.v);
  const add=cover(fut,gap*(1.05+random(s)*.2),ks=>stepienOk(s,o.owner,ks,[]));
  if(!add)continue;
  offers.push({team:o.owner,slot:o.slot,picks:add.map(f=>f.key),value:rnd(V(o.slot)+add.reduce((a,f)=>a+f.v,0)),mine:rnd(V(x.slot)),target:target?target.n:null});
 }
 d.td={slot:x.slot,offers};
 return offers;
}
function tradeDown(s,i){
 const x=onClock(s),offers=draftOffers(s),o=offers[i];if(!o||!x)return {ok:false,why:'That offer is off the table.'};
 const d=s.draft,theirs=d.order.find(z=>z.slot===o.slot&&!d.made.some(m=>m.slot===z.slot));if(!theirs||theirs.owner!==o.team)return {ok:false,why:'That pick has moved.'};
 if(o.picks.some(k=>!tradablePick(s,o.team,k)))return {ok:false,why:'One of those picks has moved.'};
 x.owner=o.team;theirs.owner=s.user;s.picks=s.picks||{};
 s.picks[`${d.year}-${x.round}-${x.orig}`]=o.team;s.picks[`${d.year}-${theirs.round}-${theirs.orig}`]=s.user;
 o.picks.forEach(k=>s.picks[k]=s.user);d.td=null;
 log(s,`Draft-day trade: the ${s.teams[o.team].name} moved up to No. ${x.slot}. You got No. ${o.slot} and ${o.picks.map(k=>pickName(s,k)).join(' and ')}.`);
 return {ok:true,why:`You're down to No. ${o.slot}, with ${o.picks.map(k=>pickName(s,k)).join(' and ')}.`};
}
// The cheapest one or two future picks that cover a price (fut sorted any way; ok screens a set for the Stepien rule)
function cover(fut,want,ok){
 let best=null;const take=(set)=>{const v=set.reduce((a,f)=>a+f.v,0);if(v>=want&&(!best||v<best.v)&&ok(set.map(f=>f.key)))best={set,v};};
 for(let i=0;i<fut.length;i++){take([fut[i]]);for(let j=i+1;j<fut.length;j++)take([fut[i],fut[j]]);}
 return best&&best.set;
}
// The Stepien rule: a team can't trade away its first-round picks so that it has none in two straight future drafts.
// A trade only fails it if it creates that gap (some real teams already have one in the data's simplified ownership).
function stepienGap(s,c,lose,gain){
 const from=s.year+1,to=s.year+6,lose1=new Set((lose||[]).filter(k=>k.split('-')[1]==='1')),has={};
 for(const p of ownedPicks(s,c))if(p.round===1&&p.year>=from){const k=`${p.year}-1-${p.orig}`;if(!lose1.has(k))has[p.year]=(has[p.year]||0)+1;}
 for(const k of gain||[]){const [y,r]=k.split('-');if(r==='1')has[+y]=(has[+y]||0)+1;}
 for(let y=from;y<to;y++)if(!has[y]&&!has[y+1])return y;
 return null;
}
const stepienOk=(s,c,lose,gain)=>(lose||[]).every(k=>k.split('-')[1]!=='1')||stepienGap(s,c,lose,gain)==null;
// Trading up: the teams picking before your next pick will swap spots for your pick plus future picks worth about 10%
// more than the gap on the pick curve, valued their way (rebuilders want more).
function draftUpOffers(s){
 if(!draftOn(s))return [];
 const d=s.draft,x=onClock(s),mineAt=d.order.slice(d.made.length).find(o=>o.owner===s.user);if(!mineAt||x.owner===s.user)return [];
 const curve=(DD()&&DD().curve)||[],V=slot=>(curve[Math.min(59,slot-1)]??0)*.8;
 // (from a second-rounder you can move into the end of the first round)
 const ahead=d.order.slice(d.made.length).filter(o=>o.slot<mineAt.slot&&o.owner!==s.user&&o.slot>=mineAt.slot-(mineAt.round===2?14:10));
 // this draft's other picks you own count too, at their slot's value: two seconds can buy a better one
 const cur=d.order.slice(d.made.length).filter(z=>z.owner===s.user&&z.slot!==mineAt.slot).map(z=>({key:`cur:${z.slot}`,v:V(z.slot)}));
 const out=[];
 for(const o of ahead.reverse()){
  const gap=V(o.slot)-V(mineAt.slot);if(gap<=.2)continue;
  const fut=ownedPicks(s,s.user).filter(p=>p.year>s.year).map(p=>{const key=`${p.year}-${p.round}-${p.orig}`;return {key,v:pickValue(s,o.owner,key)};}).concat(cur).sort((a,b)=>a.v-b.v);
  const add=cover(fut,gap*1.1,ks=>stepienOk(s,s.user,ks.filter(k=>!k.startsWith('cur:')),[]));
  if(!add)continue;
  out.push({team:o.owner,slot:o.slot,give:mineAt.slot,picks:add.map(f=>f.key),now:o.slot===x.slot});
  if(out.length>=4)break;
 }
 return out;
}
function tradeUp(s,slot){
 const o=draftUpOffers(s).find(z=>z.slot===slot);if(!o)return {ok:false,why:'That team won\'t move that pick now.'};
 const d=s.draft,theirs=d.order.find(z=>z.slot===o.slot),mine=d.order.find(z=>z.slot===o.give);
 const curOf=k=>d.order.find(z=>z.slot===+k.slice(4)&&!d.made.some(m=>m.slot===z.slot));
 if(o.picks.some(k=>k.startsWith('cur:')?!curOf(k)||curOf(k).owner!==s.user:!tradablePick(s,s.user,k)))return {ok:false,why:'One of those picks has moved.'};
 theirs.owner=s.user;mine.owner=o.team;s.picks=s.picks||{};
 for(const k of o.picks.filter(k=>k.startsWith('cur:'))){const z=curOf(k);z.owner=o.team;s.picks[`${d.year}-${z.round}-${z.orig}`]=o.team;}
 s.picks[`${d.year}-${theirs.round}-${theirs.orig}`]=s.user;s.picks[`${d.year}-${mine.round}-${mine.orig}`]=o.team;
 o.picks.filter(k=>!k.startsWith('cur:')).forEach(k=>s.picks[k]=o.team);d.td=null;
 const nm=k=>k.startsWith('cur:')?`No. ${k.slice(4)}`:pickName(s,k);
 log(s,`Draft-day trade: you moved up to No. ${o.slot} from the ${s.teams[o.team].name}, sending No. ${o.give} and ${o.picks.map(nm).join(' and ')}.`);
 return {ok:true,why:`You're up to No. ${o.slot}.`};
}
function random(s){let a=s.seed|0;a=a+0x6D2B79F5|0;s.seed=a;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;}
function rollover(s){
 if(s.phase!=='results')return {ok:false,why:'Play this season before opening the next offseason.'};
 trimHistory(s);
 const expiring=roster(s,s.user).filter(p=>p.years<=1).map(p=>p.id);
 s.year++;s.day=0;s.phase='offseason';s.offers=[];
 s.recap={year:s.year,expiring,user:s.user};
 // Players nobody signed all last season: worth less now, and the old (or twice passed over) retire
 const idle=s.players.filter(p=>!p.team&&!p.twoWay);let gone=0;
 for(const p of idle){p.idle=(p.idle||0)+1;p.market=Math.max(minimum(s,p),p.market*.8);p.rights=null;p.rfa=false;p.hold=0;p.qoMade=false;p.qoPending=false;}
 const retire=new Set(idle.filter(p=>p.age>=34||p.age>=32&&p.ovr<70||p.idle>=2).map(p=>p.id));
 if(retire.size){gone=retire.size;s.players=s.players.filter(p=>!retire.has(p.id));log(s,`${gone} free agent${gone===1?'':'s'} who went unsigned last season retired.`);}
 // ratings before the summer, for the development report
 const was=new Map(s.players.map(p=>[p.id,{r:display(p),team:p.team}]));
 for(const p of s.players){p.age++;p.newUntil=0;if(p.team){p.years--;p.tenure++;if(p.years<=0){p.rights=p.team;p.team=null;p.rfa=!!p.rfaEligible;p.hold=rnd(p.salary*(p.tenure>=3?1.5:1.2));p.lastSalary=p.salary;p.schedule=[];}else{p.salary=p.schedule.length?p.schedule.shift():p.salary;}}
  const before=p.ovr,mp=modelPlayer({...p,age:p.age-1,pot:(p.potential-70)/3.6,h:p.h??.85});const o0=mp.o,d0=mp.d;Model.develop(mp,()=>random(s));const g=GROWTH[(s.settings&&s.settings.growth)||'normal']||1;if(g!==1){mp.o=o0+(mp.o-o0)*g;mp.d=d0+(mp.d-d0)*g;}p.o=mp.o;p.d=mp.d;p.h=mp.h;p.ovr=Model.ovr(mp);p.yos=(p.yos??Math.max(0,p.age-21))+1;
  p.market=clamp(p.market*Math.exp((p.ovr-before)*.035),minimum(s,p),maximum(s,p));
 }
 // Summer development: everyone who changed, yours and the league's biggest movers (kept small for the save)
 const moves=s.players.map(p=>{const w=was.get(p.id);return w?{id:p.id,name:p.name,age:p.age,team:w.team,before:w.r,after:display(p)}:null;}).filter(x=>x&&x.after!==x.before);
 const mine=moves.filter(x=>x.team===s.user),league=moves.filter(x=>x.team&&x.team!==s.user);
 s.dev={year:s.year,mine:mine.sort((a,b)=>(b.after-b.before)-(a.after-a.before)),risers:league.filter(x=>x.after>x.before).sort((a,b)=>(b.after-b.before)-(a.after-a.before)).slice(0,6),fallers:league.filter(x=>x.after<x.before&&x.before>=78).sort((a,b)=>(a.after-a.before)-(b.after-b.before)).slice(0,4)};
 moodCheck(s,'summer');
 for(const p of s.players){if(p.extStart===s.year&&p.roseEsc){if(p.team&&roseRule(s,p)){p.salary=rnd(p.salary*1.2);p.schedule=p.schedule.map(x=>rnd(x*1.2));log(s,`${p.name} made All-NBA (or won MVP or Defensive Player): under the Rose Rule his max rookie extension rises to 30% of the cap, $${p.salary.toFixed(1)}M this season.`);}delete p.roseEsc;}}
 for(const t of Object.values(s.teams)){t.hardCap=null;t.mleUsed=0;t.mleKind=null;t.usedRoom=false;t.deadContracts=(t.deadContracts||[]).map(d=>({...d,years:d.years-1,salary:d.schedule?.[0]??d.salary,schedule:(d.schedule||[]).slice(1)})).filter(d=>d.years>0);t.dead=sum(t.deadContracts.map(d=>d.salary));}
 qualifyAll(s);decideOptions(s);
 aiResign(s);aiRookieExt(s);
 makeDraft(s,s.year);
 log(s,'Offseason opened. Contracts advanced one year; other teams re-signed the free agents they wanted back, and the rest keep cap holds until they are renounced.');
}
// ===================== Free agency: a fixed window, prices that fall, players who negotiate =====================
// Free agency runs in stages from opening day to training camp. Asking prices fall 2% a market day (down to 55% of
// his value by camp). Older players knock a little off a year for more years; young ones want short deals.
const FA_STAGES=[[0,'Opening day'],[3,'Day 3'],[7,'Week 1'],[14,'Week 2'],[21,'Week 3'],[30,'Training camp']];
function marketStage(s){let i=0;FA_STAGES.forEach(([d],k)=>{if(s.day>=d)i=k;});return {i,day:s.day,label:FA_STAGES[i][1],next:FA_STAGES[i+1]?{day:FA_STAGES[i+1][0],label:FA_STAGES[i+1][1]}:null,drop:Math.round((1-priceDrop(s))*100)};}
const priceDrop=s=>Math.max(.55,1-.02*s.day);
// Players value guaranteed money: most take less a year for more years. Veterans 31 and up most of all; a young
// player on the rise (24 or under, ceiling 4+ above his rating) wants a shorter deal or more money to sign long.
function yearsFactor(p,years){if(!years)return 1;const i=Math.min(4,years-1),riser=p.age<=24&&ceilOf(p)-display(p)>=4;return riser?[1,1,1,1.02,1.04][i]:p.age>=31?[1.1,1.02,.96,.92,.9][i]:[1.1,1.04,1,.96,.93][i];}
// Good players want to win: a rebuilding team pays 3% more per rating point above 78 (an 84 asks 18% more, a 90 36%),
// and a contender gets a small discount. Your own free agents (you hold their rights) care half as much.
function lure(s,p,c){const o=outlook(s,c),r=Math.max(0,display(p)-78),own=p.rights===c?.5:1;return o==='Rebuilding'?1+r*.02*own:o==='Contender'?1-r*.008:1;}
// Demand: the other teams that could sign him at about his value (cap room or an exception, inside their owner's budget,
// a roster spot) and that want him (he'd beat their eighth-best player, or they have fewer than 10). Fewer suitors, a
// lower price: none 65% of his value, one 80%, two 90%, three 96%, four or more full price. Counted once a market day.
const DEMAND=new WeakMap();
function suitors(s,p){
 if(p.team||p.twoWay)return 0;
 const key=`${s.year}:${s.phase}:${s.day}`;let m=DEMAND.get(s);if(!m||m.key!==key){m={key,v:new Map()};DEMAND.set(s,m);}
 if(m.v.has(p.id))return m.v.get(p.id);
 const want=p.market*.85,r=display(p);let n=0;
 for(const c of Object.keys(s.teams)){
  if(c===s.user)continue;const ros=roster(s,c);if(ros.length+s.offers.filter(o=>o.bidder===c).length>=15)continue;
  if(p.rfa&&p.rights&&p.rights!==c&&!p.qoMade)continue;
  const eighth=ros.map(display).sort((a,b)=>b-a)[7]??0;if(r<eighth+1&&ros.length>=10&&p.rights!==c)continue;
  if(payroll(s,c)+reserved(s,c)+want>budget(s,c))continue;
  if(p.rights===c||signingRoute(s,c,p,want,2).ok)n++;
 }
 m.v.set(p.id,n);return n;
}
const demand=(s,p)=>s.phase==='offseason'&&!p.team?[.65,.8,.9,.96][suitors(s,p)]??1:1;
function ask(s,p,c,years){const veteran=p.age>=30&&outlook(s,c)!=='Contender'?1.04:1;return rnd(clamp(p.market*veteran*lure(s,p,c)*yearsFactor(p,years)*priceDrop(s)*demand(s,p),minimum(s,p),maximum(s,p)));}
// What he'd really take: below his ask, more so to stay with his own team, a little more for older players, and a
// little different for every player and team (fixed for the season, so asking twice doesn't change it)
function hash01(str){let h=2166136261;for(const ch of str){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}return ((h>>>0)%10000)/10000;}
function floorPrice(s,p,c,years){return rnd(Math.max(minimum(s,p),ask(s,p,c,years)*Math.min(1/.88,(c===s.user?diff(s).floor*moodPay(p):1))*(p.rights===c?.82:.88)*(p.age>=31?.95:1)*(.96+.08*hash01(`${p.id}:${s.year}:${c}`))));}
// How an offer lands, without giving away his number: he signs, he counters, or it's too low to talk
function offerRead(s,c,p,salary,years){const f=floorPrice(s,p,c,years),a=ask(s,p,c,years);return salary+.01>=a?'yes':salary+.01>=f?'yes':salary>=f*.9?'close':'low';}
const counterOf=(s,c,p,salary,years)=>Math.min(ask(s,p,c,years),Math.ceil(Math.max(floorPrice(s,p,c,years)*1.03,salary)*10)/10);
function signCheck(s,c,p,salary,years,skipPrice){
 if(s.phase!=='offseason')return 'Free agency is closed.';
 if(!p||p.team)return 'Player is no longer available.';
 if(s.offers.some(o=>o.player===p.id))return 'An offer sheet is pending.';
 if(p.wantsOut&&c===s.user)return `${p.name} asked out. He won't re-sign with you.`;
 if(p.rfa&&p.rights&&p.rights!==c&&years<2)return 'Restricted offer sheets require at least two seasons.';
 if(!Number.isFinite(salary)||!Number.isInteger(years)||years<1||years>(p.rights===c&&p.tenure>=3?5:4))return 'Choose a valid term: up to five years with Bird rights, otherwise four.';
 const l=limits(s.year);if(salary<minimum(s,p)-.01||salary>maximum(s,p)+.01)return `His salary has to be between his minimum ($${minimum(s,p).toFixed(1)}M) and the maximum ($${maximum(s,p).toFixed(1)}M).`;
 if(roster(s,c).length+s.offers.filter(o=>o.bidder===c).length>=15)return 'No roster slot available.';
 if(payroll(s,c)+reserved(s,c)+salary>hardCap(s,c)+.001)return 'This team is hard-capped by an earlier transaction.';
 const route=signingRoute(s,c,p,salary,years);if(!route.ok)return route.why;
 if(!skipPrice&&salary+0.01<floorPrice(s,p,c,years))return 'He wants more.';
 return null;
}
function signingRoute(s,c,p,salary,years){
 const l=limits(s.year),t=s.teams[c],own=p.rights===c,after=payroll(s,c)+reserved(s,c)+salary;
 if(own&&p.tenure>=3)return {ok:true,name:'Bird rights',raise:.08};
 if(own&&salary<=Math.max((p.lastSalary||p.salary)*1.2,minimum(s,p)*1.2))return {ok:true,name:'Non-Bird rights',raise:.05};
 if(!(t.mleUsed||s.offers.some(o=>o.bidder===c&&o.route?.mle))&&capUsed(s,c,p.id)+salary-(roster(s,c).length+s.offers.filter(o=>o.bidder===c).length<12?l.min:0)<=l.cap+.001)return {ok:true,name:'Cap room',raise:.05};
 if(salary<=minimum(s,p)+.01&&years<=2)return {ok:true,name:'Minimum exception',raise:0};
 const pending=s.offers.filter(o=>o.bidder===c&&o.route?.mle),kind=t.mleKind||pending[0]?.route?.kind;const used=(t.mleUsed||0)+sum(pending.map(o=>o.salary)),nt=15.044*l.cap/164.961,tm=6.064*l.cap/164.961;
 if(t.usedRoom&&used+salary<=9.366*l.cap/164.961+.001&&years<=3)return {ok:true,name:'Room mid-level',mle:salary,kind:'room'};
 if(!t.usedRoom&&kind!=='tax'&&used+salary<=nt+.001&&after<=l.first&&years<=4)return {ok:true,name:'Non-taxpayer mid-level',raise:.05,hard:l.first,mle:salary,kind:'nt'};
 if(!t.usedRoom&&used+salary<=tm+.001&&after<=l.second&&years<=2&&(kind!=='nt'))return {ok:true,name:'Taxpayer mid-level',raise:.05,hard:l.second,mle:salary,kind:'tax'};
 return {ok:false,why:'No legal signing method for this offer. Reduce salary or term, clear cap room, or use retained rights. Mid-level spending cannot cross its apron hard cap.'};
}
function offerSchedule(s,p,salary,years){return Array.from({length:years},(_,i)=>Math.max(salary,minimum({year:s.year+i},{...p,yos:(p.yos??Math.max(0,p.age-20))+i})));}
function preview(s,c,p,salary,years){const why=signCheck(s,c,p,salary,years,true),read=p&&!p.team?offerRead(s,c,p,salary,years):null,route=signingRoute(s,c,p,salary,years);return {ok:!why,why,read,ask:p?ask(s,p,c,years):0,route:route.name||'Unavailable',total:rnd(sum(offerSchedule(s,p,salary,years))),payroll:rnd(payroll(s,c)+salary),schedule:offerSchedule(s,p,salary,years)};}
function commitSign(s,p,c,salary,years,route){const retained=p.rights===c;route=route||signingRoute(s,c,p,salary,years);const t=s.teams[c];if(route.mle){t.mleUsed=(t.mleUsed||0)+salary;t.mleKind=route.kind;}if(route.name==='Cap room')t.usedRoom=true;if(route.hard)t.hardCap=Math.min(t.hardCap||Infinity,route.hard);p.team=c;p.salary=salary;p.years=years;p.schedule=offerSchedule(s,p,salary,years).slice(1);p.rights=null;p.hold=0;p.rfa=false;p.rfaEligible=false;p.tenure=retained?p.tenure:0;if(!retained){p.joined={team:c,year:s.year,fa:true};clearMood(p);if(c===s.user&&display(p)>=82)fanShift(s,3,`${p.name} picked ${s.teams[c].name.split(' ').slice(0,-1).join(' ')}`);}p.newUntil=s.day+90;log(s,`${s.teams[c].name} signed ${p.name}: ${years} years, $${sum(contractSchedule(p)).toFixed(1)}M total ($${salary.toFixed(1)}M first year), via ${route.name}.`);}
function sign(s,c,id,salary,years){const p=s.players.find(p=>p.id===id),err=signCheck(s,c,p,salary,years,true);if(err)return {ok:false,why:err};
 if(salary+0.01<floorPrice(s,p,c,years)){const k=counterOf(s,c,p,salary,years);return {ok:false,counter:{salary:k,years},why:`${p.name} counters: $${k.toFixed(1)}M a year for ${years} year${years===1?'':'s'}.`};}if(p.rfa&&p.rights&&p.rights!==c){s.offers.push({player:id,bidder:c,owner:p.rights,salary,years,route:signingRoute(s,c,p,salary,years),expires:s.day+2});log(s,`${p.name} signed an offer sheet with ${s.teams[c].name}; ${s.teams[p.rights].name} has two days to match.`);}else commitSign(s,p,c,salary,years);return {ok:true};}
function resolve(s,id,match){const o=s.offers.find(x=>x.player===id);if(!o)return {ok:false,why:'Offer not found.'};const p=s.players.find(x=>x.id===id);if(match&&(roster(s,o.owner).length+s.offers.filter(x=>x.bidder===o.owner).length>=15||payroll(s,o.owner)+reserved(s,o.owner)+o.salary>hardCap(s,o.owner)))return {ok:false,why:'Matching would exceed a roster limit or hard cap.'};s.offers=s.offers.filter(x=>x!==o);commitSign(s,p,match?o.owner:o.bidder,o.salary,o.years,match?{name:'RFA matching rights'}:o.route);log(s,`${s.teams[o.owner].name} ${match?'matched':'declined'} the offer sheet for ${p.name}.`);return {ok:true};}
function renounce(s,c,id){const p=s.players.find(x=>x.id===id);if(!p||p.team||p.rights!==c||s.offers.some(o=>o.player===id))return {ok:false,why:'Rights cannot be renounced now.'};p.rights=null;p.rfa=false;p.hold=0;log(s,`${s.teams[c].name} renounced ${p.name}.`);return {ok:true};}
function release(s,c,id){const p=s.players.find(x=>x.id===id);if(!p||p.team!==c||s.phase!=='offseason')return {ok:false,why:'Player cannot be waived now.'};const t=s.teams[c];
 // a second-round pick's deal isn't guaranteed until the season starts: cutting him that summer costs nothing
 if(p.ngUntil===s.year){p.team=null;p.rights=null;p.rfa=false;p.hold=0;p.newUntil=0;if(c===s.user)log(s,`You released ${p.name}, this summer's second-round pick. His deal wasn't guaranteed yet.`);return {ok:true,why:`${p.name} released. His deal wasn't guaranteed, so it costs nothing.`};}if(t.expansion&&s.year===2027&&p.expDraft){p.team=null;p.rights=null;p.rfa=false;p.hold=0;p.newUntil=0;log(s,`${t.name} waived ${p.name}. Under the expansion rule his salary comes off the cap before the first season.`);return {ok:true,why:`${p.name} waived. He's off your cap.`};}t.deadContracts=t.deadContracts||[];t.deadContracts.push({name:p.name,salary:p.salary,years:p.years,schedule:contractSchedule(p).slice(1)});t.dead=(t.dead||0)+p.salary;p.team=null;p.rights=null;p.rfa=false;p.hold=0;p.newUntil=0;if(c===s.user)log(s,`You waived ${p.name}. His guaranteed salary stays on your books.`);return {ok:true,why:`${p.name} waived. His $${sum(t.deadContracts.at(-1).schedule.concat(p.salary)).toFixed(1)}M stays on your books.`};}
// Trade exceptions a team holds now (each lasts about a year: through the same trade window a year later)
function tpesOf(s,c){const t=s.teams[c];t.tpes=(t.tpes||[]).filter(x=>x.amt>.05&&(x.year===s.year||x.year===s.year-1&&x.phase==='deadline'&&s.phase!=='deadline'));return t.tpes;}
// A player acquired in a trade can be traded again alone right away, but can't be packaged with other players until
// the next trade window (the CBA's two months)
const justAcquired=(s,p)=>p.acq&&p.acq.year===s.year&&p.acq.phase===s.phase;
function tradeSide(s,c,out,inc){
 const l=limits(s.year),before=payroll(s,c),os=sum(out.map(p=>p.salary)),ins=sum(inc.map(p=>p.salary)),after=before-os+ins;
 if(roster(s,c).length-out.length+inc.length+s.offers.filter(o=>o.bidder===c).length>15)return {error:'Trade would exceed 15 roster spots.'};
 if(s.phase==='offseason'&&out.some(p=>p.newUntil>s.day))return {error:'A recently signed player is not trade eligible in this offseason.'};
 const fresh=out.length>1&&out.find(p=>justAcquired(s,p));
 if(fresh)return {error:`${fresh.name} was just acquired in a trade. He can be traded alone, but can't be packaged with other players until the next trade window.`};
 if(after+reserved(s,c)>hardCap(s,c)+.001)return {error:'Trade violates the team’s existing hard cap.'};
 if(after>l.second&&out.length>1&&ins>Math.max(0,...out.map(p=>p.salary))+.001)return {error:'Second-apron team cannot aggregate salaries to acquire this package.'};
 let hard=null,rule,allowed=Infinity,tpe=null;
 const room=l.cap+.25-(capUsed(s,c)-os);
 if(after>l.first){allowed=os;rule='Above the first apron after the trade: no more salary back than out';if(ins>os+.001)return {error:`Above the first apron, incoming salary ($${ins.toFixed(1)}M) can't exceed outgoing ($${os.toFixed(1)}M).`,os,ins,allowed,rule,after};}
 else if(ins<=room){rule='Under the cap: absorbed into cap room';allowed=room;}
 else {
  const t1=l.cap*(9.096/164.961),t2=l.cap*(35.17/164.961);
  allowed=os<=t1?2*os+.25:os<=t2?os+l.match:1.25*os+.25;
  rule=os<=.05?'Nothing going out: up to $0.25M back':os<=t1?`Sending out $${t1.toFixed(1)}M or less: up to 200% back, plus $0.25M`:os<=t2?`Sending out $${t1.toFixed(1)}M to $${t2.toFixed(1)}M: up to $${l.match.toFixed(1)}M more back`:`Sending out more than $${t2.toFixed(1)}M: up to 125% back, plus $0.25M`;
  if(ins>allowed+.001){
   // a trade exception can take in the rest (it can't be combined with another exception)
   const ex=tpesOf(s,c).map((x,i)=>({x,i})).filter(({x})=>x.amt+.25>=ins-allowed).sort((a,b)=>a.x.amt-b.x.amt)[0];
   if(!ex)return {error:`Incoming salary ($${ins.toFixed(1)}M) is more than the $${allowed.toFixed(1)}M they can take back for $${os.toFixed(1)}M out.`,os,ins,allowed,rule,after};
   tpe={i:ex.i,use:Math.min(ex.x.amt,rnd(ins-allowed))};rule+=`, plus $${tpe.use.toFixed(1)}M of the ${ex.x.from} trade exception`;
  }
  if(ins>os+.25)hard=l.first;
 }
 if(out.length>1&&ins>Math.max(0,...out.map(p=>p.salary))+.25)hard=Math.min(hard||Infinity,l.second);
 return {after,hard,os,ins,allowed,rule,tpe,big:Math.max(0,...out.map(p=>p.salary))};
}
function tradeValue(s,c,p){const rebuild=outlook(s,c)==='Rebuilding',r=roster(s,c),need=r.filter(x=>x.pos===p.pos).length<2?3:0;return (p.ovr-62)*(rebuild?1:1.6)+(rebuild?Math.max(0,28-p.age)*2:0)+Math.max(0,p.potential-p.ovr)*.6+(p.market-p.salary)*Math.min(p.years,3)*.35+need;}
// What a pick is worth to a team: the slot it projects to (from how strong its original team is now, pulled toward the
// middle for later years), valued on the NBA hub's pick curve, discounted 5% a year. Rebuilders like picks more.
let RANKC=null;
function pickValue(s,c,key){
 const [y,r,orig]=key.split('-'),yr=+y,rd=+r,d=DD();
 const k=s.year+':'+s.day+':'+s.players.length;if(!RANKC||RANKC.k!==k){const codes=Object.keys(s.teams).sort((x,z)=>strength(s,x)-strength(s,z));RANKC={k,rank:Object.fromEntries(codes.map((x,i)=>[x,i+1])),n:codes.length};}
 const ahead=Math.max(0,yr-s.year),raw=RANKC.rank[orig]||15,w=Math.max(0,1-ahead*.3),mid=raw*w+(RANKC.n/2)*(1-w);
 // the curve is steep at the top, so a pick's worth is its value averaged over where it could land, not the value of
 // the average slot: a 2031 first could be No. 2 or No. 28 (the further out, the wider)
 const curve=(d&&d.curve)||[],n=RANKC.n,sd=(rd===2?2.5:2)+Math.min(ahead,3)*2.6;let tot=0,wt=0;
 for(let k=1;k<=n;k++){const g=Math.exp(-((k-mid)**2)/(2*sd*sd));tot+=g*(curve[Math.min(59,k-1+(rd===2?n:0))]??1);wt+=g;}
 const m=(wt?tot/wt:1)*Math.pow(.95,ahead);
 const mood=outlook(s,c)==='Rebuilding'?1.3:outlook(s,c)==='Contender'?.75:1;
 return m*.8*mood;
}
const pickKey=id=>id.startsWith('pick:')?id.slice(5):null;
function tradablePick(s,c,key){const [y,r,o]=key.split('-');return !!s.teams[o]&&pickOwner(s,+y,+r,o)===c&&+y>=s.year&&+y<=s.year+6&&!(s.draft&&s.draft.year===+y);}
function evaluateTrade(s,a,b,outIds,inIds){
 if(s.phase!=='offseason'&&s.phase!=='deadline')return {ok:false,why:'Trades reopen next offseason.'};
 if(draftOn(s))return {ok:false,why:'Trades reopen once the draft is done.'};
 const outP=outIds.map(pickKey).filter(Boolean),inP=inIds.map(pickKey).filter(Boolean);
 if(outP.some(k=>!tradablePick(s,a,k))||inP.some(k=>!tradablePick(s,b,k)))return {ok:false,why:'One of those picks has moved or can no longer be traded. Select again.'};
 outIds=outIds.filter(id=>!pickKey(id));inIds=inIds.filter(id=>!pickKey(id));
 if(a===b||!s.teams[a]||!s.teams[b])return {ok:false,why:'Choose two different teams.'};
 if(new Set(outIds).size!==outIds.length||new Set(inIds).size!==inIds.length||!outIds.length&&!inIds.length&&!outP.length&&!inP.length)return {ok:false,why:'Select a valid package.'};
 const out=outIds.map(id=>s.players.find(p=>p.id===id)),inc=inIds.map(id=>s.players.find(p=>p.id===id));
 if(out.some(p=>!p||p.team!==a)||inc.some(p=>!p||p.team!==b))return {ok:false,why:'Roster changed; select again.'};
 const back=out.find(p=>justAcquired(s,p)&&p.acq.from===b)||inc.find(p=>justAcquired(s,p)&&p.acq.from===a);
 if(back)return {ok:false,why:`The ${s.teams[back.acq.from].name} just traded ${back.name} away. They can't take him back until the next trade window.`};
 if(!stepienOk(s,a,outP,inP)||!stepienOk(s,b,inP,outP))return {ok:false,why:`Stepien rule: the ${s.teams[!stepienOk(s,a,outP,inP)?a:b].name} can't go without a first-round pick in back-to-back future drafts.`};
 const aa=tradeSide(s,a,out,inc),bb=tradeSide(s,b,inc,out);if(aa.error||bb.error)return {ok:false,why:`${s.teams[aa.error?a:b].name}: ${aa.error||bb.error}`,aa,bb};
 const savings=(payroll(s,b)+tax(s,b))-(bb.after+tax(s,b,bb.after));
 const pressure=payroll(s,b)>budget(s,b)?1.1:.2;
 const delta=sum(out.map(p=>tradeValue(s,b,p)))-sum(inc.map(p=>tradeValue(s,b,p)))+sum(outP.map(k=>pickValue(s,b,k)))-sum(inP.map(k=>pickValue(s,b,k)))+savings*pressure;
 const rejects=bb.after>budget(s,b)&&bb.after>payroll(s,b)+.01;
 const starLoss=inc.some(p=>p.ovr>=90)&&!out.some(p=>p.ovr>=86);
 // No team hands over a good player (80+) for scraps to save money: what it gets back, in on-court value above
 // replacement plus what the picks are worth, has to come close to what it gives. A rebuilding team selling veterans
 // (28 and up) for youth and picks takes less.
 // (on a curve: one star is worth more than two average players, the way teams actually value consolidation)
 const lift=x=>Math.pow(Math.max(0,impact(x)+2.5),1.6),gives=sum(inc.map(lift)),gets=sum(out.map(lift))+sum(outP.map(k=>pickValue(s,b,k)))*.35;
 const selling=outlook(s,b)==='Rebuilding'&&inc.every(p=>p.age>=28);
 const drain=inc.some(p=>display(p)>=80)&&gives>gets*(selling?2.2:1.15)+.3;
 const cheapDump=outlook(s,b)==='Contender'&&inc.some(p=>p.ovr>=82&&p.market>=p.salary*.8)&&!out.some(p=>p.ovr>=78||p.age<=24&&p.potential>=85);
 return {ok:!rejects&&!starLoss&&!drain&&!cheapDump&&delta>=diff(s).trade,legal:true,why:drain?'They won\'t give up that much talent for what you\'re offering. Add a real player or more picks.':cheapDump?'A contender will not dump a productive core player for cap relief alone.':rejects?'Ownership rejects the added payroll.':starLoss?'Their franchise player requires a credible star return.':delta<diff(s).trade?'The return does not justify the talent, age and contract value they give up.':`Accepted: roster fit and value justify the deal. Their payroll and tax ${savings>=0?'drop':'rise'} $${Math.abs(savings).toFixed(1)}M.`,aa,bb,out,inc,outP,inP};
}
const pickName=(s,k)=>{const [y,r,o]=k.split('-');return `${y} ${r==='1'?'1st':'2nd'} (${s.teams[o]?s.teams[o].name.split(' ').pop():o})`;};
function trade(s,a,b,outIds,inIds){const e=evaluateTrade(s,a,b,outIds,inIds);if(!e.ok)return e;e.out.forEach(p=>p.team=b);e.inc.forEach(p=>p.team=a);s.picks=s.picks||{};e.outP.forEach(k=>s.picks[k]=b);e.inP.forEach(k=>s.picks[k]=a);if(e.aa.hard)s.teams[a].hardCap=Math.min(s.teams[a].hardCap||Infinity,e.aa.hard);if(e.bb.hard)s.teams[b].hardCap=Math.min(s.teams[b].hardCap||Infinity,e.bb.hard);log(s,`${s.teams[a].name} sent ${e.out.map(p=>p.name).concat(e.outP.map(k=>pickName(s,k))).join(', ')||'cap room'} to ${s.teams[b].name} for ${e.inc.map(p=>p.name).concat(e.inP.map(k=>pickName(s,k))).join(', ')||'cap relief'}.`);const u=s.user;let fan='';if(a===u||b===u){const out=a===u?e.out:e.inc,inn=a===u?e.inc:e.out,loved=out.filter(p=>display(p)>=82||yearsWith(s,{...p,team:u})>=2&&display(p)>=76);
  let d=Math.max(-10,-sum(loved.map(p=>p.wantsOut?2:4)))+(inn.some(p=>display(p)>=85)?3:0);
  if(d){fanShift(s,d,d<0?`the fans loved ${loved.map(p=>p.name).join(' and ')}`:`a star is coming to town`);fan=d<0?` The fans aren't happy to see ${loved.map(p=>p.name).join(' and ')} go.`:' The fans are fired up.';}}
 if(a===s.user||b===s.user){const me=a===s.user,sent=me?e.out:e.inc,got=me?e.inc:e.out,sp=me?e.outP:e.inP,gp=me?e.inP:e.outP;s.deals=(s.deals||[]).concat([{year:s.year,phase:s.phase,with:me?b:a,sent:sent.map(p=>[p.id,p.name,display(p),p.age]),got:got.map(p=>[p.id,p.name,display(p),p.age]),sentPicks:sp,gotPicks:gp}]).slice(-60);}
 e.out.forEach(p=>{p.acq={year:s.year,phase:s.phase,from:a};});e.inc.forEach(p=>{p.acq={year:s.year,phase:s.phase,from:b};});e.out.concat(e.inc).forEach(p=>{p.joined={team:p.team,year:s.year};clearMood(p);});
 // trade exceptions: one used takes what it absorbed; a team over the cap that sends out more salary than it takes
 // back gets one (up to its biggest outgoing salary)
 for(const [c,side,out,inc] of [[a,e.aa,e.out,e.inc],[b,e.bb,e.inc,e.out]]){
  if(side.tpe){const t=tpesOf(s,c)[side.tpe.i];if(t){t.amt=rnd(t.amt-side.tpe.use);}}
  const os=sum(out.map(p=>p.salary)),ins=sum(inc.map(p=>p.salary));
  if(out.length&&os-ins>.5&&payroll(s,c)>limits(s.year).cap){const big=out.slice().sort((x,y)=>y.salary-x.salary)[0],amt=rnd(Math.min(os-ins,big.salary));tpesOf(s,c).push({amt,from:big.name,year:s.year,phase:s.phase});if(c===s.user)fan+=` You get a $${amt.toFixed(1)}M trade exception for ${big.name}.`;}
 }
 tpesOf(s,a);tpesOf(s,b);
 return {ok:true,why:(e.why||'')+fan};}
function advance(s){
 if(s.phase!=='offseason')return {ok:false,why:'Open the next offseason first.'};const w=waiting(s);if(w)return {ok:false,why:w};if(draftOn(s))return {ok:false,why:'Finish the draft first. Free agency opens after it.'};if(s.offers.some(o=>o.owner===s.user&&o.expires<=s.day))return {ok:false,why:'Decide on the pending offer sheet first.'};s.day++;
 for(const o of [...s.offers])if(o.expires<=s.day){if(o.owner===s.user)return {ok:true,why:'An offer sheet needs your decision before advancing again.'};const p=s.players.find(p=>p.id===o.player);resolve(s,o.player,payroll(s,o.owner)+o.salary<=budget(s,o.owner)&&p.market*1.2>=o.salary&&roster(s,o.owner).length<15);}
 const codes=Object.keys(s.teams).filter(c=>c!==s.user);
 // AI salary relief only happens when both clubs approve the package.
 let deals=0;
 for(const seller of codes){
  if(payroll(s,seller)<=budget(s,seller)||deals>=3)continue;
  const candidates=roster(s,seller).filter(p=>p.ovr<90&&p.newUntil<=s.day).sort((a,b)=>(b.salary-b.market)-(a.salary-a.market));
  let done=false;
  for(const p of candidates){for(const buyer of codes){if(buyer===seller||payroll(s,buyer)+p.salary>budget(s,buyer))continue;
   const a=evaluateTrade(s,buyer,seller,[],[p.id]),b=evaluateTrade(s,seller,buyer,[p.id],[]);
   if(a.ok&&b.ok){trade(s,buyer,seller,[],[p.id]);deals++;done=true;break;}
  }if(done)break;}
 }

 for(const c of codes){
  const opts=s.players.filter(p=>!p.team).sort((a,b)=>(b.ovr+(b.rights===c?4:0))-(a.ovr+(a.rights===c?4:0)));
  for(const p of opts){const salary=ask(s,p,c),years=p.age<28?3:p.age<32?2:1;if(payroll(s,c)+reserved(s,c)+salary>budget(s,c))continue;if(sign(s,c,p.id,salary,years).ok)break;}
  // Renounce unaffordable expiring rights after a week so the market can open.
  if(s.day>=7)for(const p of s.players.filter(p=>!p.team&&p.rights===c&&!p.rfa))renounce(s,c,p.id);
 }
 return {ok:true,why:'Market advanced one day. Other teams made offers within their budgets.'};
}
// Play the season. With stop='deadline' it pauses halfway, at the trade deadline (phase 'deadline'), where trades are
// open; calling it again plays the rest, then the playoffs.
// Extensions: a player in the last year of his deal can sign on for more years before he reaches free agency, in the
// offseason or at the deadline. No cap room needed. His price is his value for that length (no free-agency discount by
// day), and like a free agent he'll take a bit less, and counter below that.
// A player on his rookie scale bets on himself: his ask adds 1.2% for every point his ceiling is above his rating (up to 30%)
const ceilOf=p=>display({o:(p.potential-70)/3.6,d:0});
function extAsk(s,p,years){const bet=p.rookieScale?1+clamp((ceilOf(p)-display(p))*.012,0,.3):1;return rnd(clamp(p.market*bet*yearsFactor(p,years),minimum({year:s.year+1},{...p,yos:(p.yos??Math.max(0,p.age-20))+1}),p.rookieScale?rookieMax(s,p):maximum({year:s.year+1},p)));}
const extFloor=(s,p,c,years)=>rnd(Math.max(minimum({year:s.year+1},{...p,yos:(p.yos??0)+1}),extAsk(s,p,years)*.86*diff(s).floor*moodPay(p)*(.96+.08*hash01(`${p.id}:${s.year}:ext`))));
function extendCheck(s,c,p,salary,years){
 if(s.phase!=='offseason'&&s.phase!=='deadline')return 'Extensions open in the offseason and at the trade deadline.';
 if(!p||p.team!==c)return 'He isn\'t on your roster.';
 if(p.wantsOut)return `${p.name} has asked for a trade. He won't talk about an extension.`;
 if(p.years!==1)return 'Only a player in the last year of his deal can be extended.';
 const rs=!!p.rookieScale;
 if(rs&&s.phase==='deadline')return `Rookie-scale extensions close when the season starts. ${p.name} will be a restricted free agent this summer.`;
 if(!Number.isInteger(years)||years<1||years>(rs?5:4))return `Extend him one to ${rs?'five':'four'} more years.`;
 const lo=minimum({year:s.year+1},{...p,yos:(p.yos??0)+1}),hi=rs?rookieMax(s,p):maximum({year:s.year+1},p);
 if(!Number.isFinite(salary)||salary<lo-.01||salary>hi+.01)return `His salary has to be between $${lo.toFixed(1)}M and $${hi.toFixed(1)}M.`;
 return null;
}
function extendPreview(s,c,p,salary,years){const why=extendCheck(s,c,p,salary,years),f=p?extFloor(s,p,c,years):0;return {ok:!why,why,ask:p?extAsk(s,p,years):0,read:!p?null:salary+.01>=f?'yes':salary>=f*.9?'close':'low',total:rnd(salary*years)};}
function extend(s,c,id,salary,years){
 const p=s.players.find(x=>x.id===id),why=extendCheck(s,c,p,salary,years);if(why)return {ok:false,why};
 const f=extFloor(s,p,c,years);if(salary+.01<f){const k=Math.min(extAsk(s,p,years),Math.ceil(Math.max(f*1.03,salary)*10)/10);return {ok:false,counter:{salary:k,years},why:`${p.name} counters: $${k.toFixed(1)}M a year for ${years} more year${years===1?'':'s'}.`};}
 const rs=p.rookieScale;p.schedule=p.schedule.concat(Array.from({length:years},()=>rnd(salary)));p.years+=years;p.rfaEligible=false;p.twoWay=false;p.rookieScale=false;p.extStart=s.year+1;
 if(rs&&salary>=limits(s.year+1).cap*.25-.05&&!roseRule(s,p))p.roseEsc=true;
 log(s,`${s.teams[c].name} ${rs?'signed a rookie extension with':'extended'} ${p.name}: ${years} more year${years===1?'':'s'} at $${salary.toFixed(1)}M a year, starting ${s.year+1}-${String(s.year+2).slice(-2)}.`);
 return {ok:true,why:`${p.name} is signed through ${s.year+years}-${String(s.year+years+1).slice(-2)}.`};
}
// Who to cut to make room: the least useful players first, with what each costs. Expansion-draft players waived the
// summer of the draft come off the cap for free; anyone else's guaranteed money stays on your books.
function cutList(s,c){
 const free=p=>s.teams[c].expansion&&s.year===2027&&p.expDraft||p.ngUntil===s.year;
 return roster(s,c).map(p=>({id:p.id,name:p.name,ovr:display(p),salary:p.salary,years:p.years,free:free(p),owed:free(p)?0:rnd(sum(contractSchedule(p)))})).sort((a,b)=>(b.free-a.free)||((a.ovr+a.owed*.6)-(b.ovr+b.owed*.6)));   // free cuts first, then the least player for the least money
}
// ===================== Trade calls =====================
// Computer teams call with offers: one of your players they want, for one or two of theirs at about the same salary
// (they give up the ones they value least), sometimes with a pick to sweeten it. Each offer is one they'd accept and
// legal for both sides. New calls come with each free-agency stage and at the deadline.
const tradeOpen=s=>s.phase==='offseason'&&!draftOn(s)||s.phase==='deadline';
const movable=(s,p)=>s.phase==='deadline'||p.newUntil<=s.day;
function buildOffer(s,c,p){
 const u=s.user,theirs=roster(s,c).filter(q=>movable(s,q)).sort((a,b)=>tradeValue(s,c,a)-tradeValue(s,c,b)).slice(0,9),sets=[];
 if(p.salary<=limits(s.year).min*1.6&&payroll(s,c)+p.salary<=limits(s.year).cap)sets.push([]);
 theirs.forEach((q,i)=>{sets.push([q]);theirs.slice(i+1,i+5).forEach(r=>sets.push([q,r]));});
 let best=null;
 for(const set of sets){
  const sal=sum(set.map(q=>q.salary));if(set.length&&Math.abs(sal-p.salary)>Math.max(3,p.salary*.3))continue;
  // they won't give back more on-court value (impact above replacement) than they get, unless they're rebuilding
  // and getting younger
  const lift=x=>Math.max(0,impact(x)+2.5),gets=lift(p),gives=sum(set.map(lift)),younger=p.age+2<Math.min(...set.map(q=>q.age),99);
  if(gives>gets*(outlook(s,c)==='Rebuilding'&&younger?1.25:1.05)+.2)continue;
  const ids=set.map(q=>q.id);if(!evaluateTrade(s,u,c,[p.id],ids).ok)continue;
  const gain=sum(set.map(q=>tradeValue(s,u,q)))-tradeValue(s,u,p);
  if(!best||gain>best.gain)best={team:c,give:[p.id],get:ids,picks:[],gain};
 }
 if(!best)return null;
 // a pick to sweeten it, if they'd still say yes
 const sweet=ownedPicks(s,c).filter(x=>x.year>s.year).map(x=>`${x.year}-${x.round}-${x.orig}`).filter(k=>tradablePick(s,c,k)).sort((a,b)=>pickValue(s,c,a)-pickValue(s,c,b));
 for(const k of sweet.slice(0,4))if(evaluateTrade(s,u,c,[p.id],best.get.concat('pick:'+k)).ok){best.picks=[k];best.gain+=pickValue(s,u,k);break;}
 best.gain=rnd(best.gain);
 return best.gain>-8?best:null;
}
function cpuOffers(s){
 if(!tradeOpen(s))return [];
 const key=`${s.year}:${s.phase}:${marketStage(s).i}`;
 if(s.cpu&&s.cpu.key===key)return s.cpu.offers.filter(o=>!o.done);
 const mine=roster(s,s.user).filter(p=>movable(s,p)),teams=Object.keys(s.teams).filter(c=>c!==s.user),offers=[];
 for(let i=teams.length-1;i>0;i--){const j=Math.floor(random(s)*(i+1));[teams[i],teams[j]]=[teams[j],teams[i]];}
 for(const c of teams){
  if(offers.length>=3)break;
  const want=mine.filter(p=>!offers.some(o=>o.give.includes(p.id))).map(p=>({p,v:tradeValue(s,c,p)})).sort((a,b)=>b.v-a.v).slice(0,2);
  for(const {p} of want){const o=buildOffer(s,c,p);if(o){offers.push(o);break;}}
 }
 s.cpu={key,offers};
 return offers;
}
// What every team would give for one of your players, best for you first
function shopOffers(s,id){
 const p=s.players.find(x=>x.id===id);if(!tradeOpen(s)||!p||p.team!==s.user||!movable(s,p))return [];
 return Object.keys(s.teams).filter(c=>c!==s.user).map(c=>buildOffer(s,c,p)).filter(Boolean).sort((a,b)=>b.gain-a.gain).slice(0,4);
}
function acceptOffer(s,o){
 const r=trade(s,s.user,o.team,o.give,o.get.concat(o.picks.map(k=>'pick:'+k)));
 if(r.ok&&s.cpu)s.cpu.offers.forEach(x=>{if(x.team===o.team||x.give.some(id=>o.give.includes(id)))x.done=true;});
 return r;
}
// ===================== Trade finder =====================
// What it would take to get one player: your players they'd want (the ones worth least to you first), alone or in
// pairs, plus picks if needed, cheapest for you first. Every package is legal and one they'd accept.
function userPicks(s){return ownedPicks(s,s.user).filter(x=>x.year>s.year).map(x=>`${x.year}-${x.round}-${x.orig}`).filter(k=>tradablePick(s,s.user,k)).sort((a,b)=>pickValue(s,s.user,a)-pickValue(s,s.user,b));}
function packagesFor(s,qid,limit){
 const u=s.user,q=s.players.find(x=>x.id===qid);if(!tradeOpen(s)||!q||!q.team||q.team===u||!movable(s,q))return [];
 const c=q.team,mine=roster(s,u).filter(p=>movable(s,p)).sort((a,b)=>tradeValue(s,u,a)-tradeValue(s,u,b)).slice(0,10);
 const picks=userPicks(s),seconds=picks.filter(k=>k.split('-')[1]==='2'),firsts=picks.filter(k=>k.split('-')[1]==='1');
 const ladder=[[],seconds.slice(0,1),seconds.slice(0,2),firsts.slice(0,1),firsts.slice(0,1).concat(seconds.slice(0,1)),firsts.slice(0,2)].filter((l,i,a)=>i===0||l.length&&JSON.stringify(l)!==JSON.stringify(a[i-1]));
 const sets=[[]];mine.forEach((p,i)=>{sets.push([p]);mine.slice(i+1).forEach(r=>sets.push([p,r]));});
 const out=[],seen=new Set();
 for(const set of sets){
  const sal=sum(set.map(p=>p.salary));if(set.length&&sal>q.salary*1.6+5)continue;
  for(const pk of ladder){
   const ids=set.map(p=>p.id).concat(pk.map(k=>'pick:'+k));if(!ids.length)continue;
   if(!evaluateTrade(s,u,c,ids,[q.id]).ok)continue;
   const cost=rnd(sum(set.map(p=>tradeValue(s,u,p)))+sum(pk.map(k=>pickValue(s,u,k)))),key=ids.slice().sort().join();
   if(!seen.has(key)){seen.add(key);out.push({team:c,give:set.map(p=>p.id),pay:pk,picks:[],get:[q.id],cost});}
   break;
  }
 }
 return out.sort((a,b)=>a.cost-b.cost).slice(0,limit||3).map(o=>({...o,gain:rnd(tradeValue(s,u,q)-o.cost)}));
}
function makePackage(s,o){
 const r=trade(s,s.user,o.team,o.give.concat((o.pay||[]).map(k=>'pick:'+k)),o.get.concat((o.picks||[]).map(k=>'pick:'+k)));
 if(r.ok&&s.cpu)s.cpu.offers.forEach(x=>{if(x.give.some(id=>o.give.includes(id))||x.get.some(id=>o.get.includes(id)))x.done=true;});
 return r;
}
// The finder: ready-made deals for a goal. upgrade:POS (better than your best there), young (24 and under with upside),
// picks (your veterans for picks), cap (shed salary, paying in picks if it takes that)
function tradeFinder(s,goal){
 if(!tradeOpen(s))return [];
 const u=s.user,others=s.players.filter(p=>p.team&&p.team!==u&&movable(s,p));
 if(goal.startsWith('upgrade:')){
  const pos=goal.slice(8),best=Math.max(0,...roster(s,u).filter(p=>p.pos===pos).map(display));
  return others.filter(p=>p.pos===pos&&display(p)>best).sort((a,b)=>display(b)-display(a)).slice(0,14).map(q=>packagesFor(s,q.id,1)[0]).filter(Boolean).slice(0,5);
 }
 if(goal==='young')return others.filter(p=>p.age<=24&&p.potential>=74).sort((a,b)=>b.potential-a.potential).slice(0,14).map(q=>packagesFor(s,q.id,1)[0]).filter(Boolean).slice(0,5);
 if(goal==='picks')return roster(s,u).filter(p=>p.age>=28&&movable(s,p)).sort((a,b)=>b.salary-a.salary).flatMap(p=>shopOffers(s,p.id).filter(o=>o.picks.length).slice(0,1)).slice(0,5);
 if(goal==='cap'){
  const res=[],picks=userPicks(s).filter(k=>k.split('-')[1]==='2');
  for(const p of roster(s,u).filter(p=>movable(s,p)&&p.salary>=4).sort((a,b)=>(b.salary-b.market)-(a.salary-a.market)).slice(0,6)){
   for(const c of Object.keys(s.teams).filter(c=>c!==u&&payroll(s,c)+p.salary<=limits(s.year).cap+.01)){
    let hit=null;for(const pk of [[],picks.slice(0,1),picks.slice(0,2)]){if(evaluateTrade(s,u,c,[p.id].concat(pk.map(k=>'pick:'+k)),[]).ok){hit=pk;break;}}
    if(hit){res.push({team:c,give:[p.id],pay:hit,picks:[],get:[],cost:rnd(tradeValue(s,u,p)+sum(hit.map(k=>pickValue(s,u,k)))),gain:0,saves:p.salary});break;}
   }
   if(res.length>=5)break;
  }
  return res;
 }
 return [];
}
// ===================== The owner =====================
// Projected wins from roster strength against the league (about 2.6 wins a point of net rating). When the season
// starts the owner sets a target a little under the projection; how you do against it moves your job security, and
// below 15 you're fired.
// Games played and missed are kept for last season only (the save grows about 30KB a season otherwise)
function trimHistory(s){s.history.slice(0,-1).forEach(h=>{delete h.availability;delete h.missed;});}
function playoffLabel(po,c){if(!po)return '';if(po.champ===c)return 'Won the title';if(!po.seeds.includes(c))return 'Missed the playoffs';const r=po.rounds.findIndex(rd=>rd.some(x=>(x[0]===c||x[1]===c)&&(x[0]===c?x[2]<4:x[3]<4)));return ['Lost in the first round','Lost in the second round','Lost in the conference finals','Lost in the Finals'][r]||'Made the playoffs';}
// ===================== Injuries =====================
// An injury gets its length when it happens (about 8 games on average, the same rate the model has always used, from
// a day-to-day tweak to a season-ender) and a kind that fits the length.
const INJ_KIND=[[2,['sore knee','ankle sprain','illness','back spasms','sore wrist']],[8,['ankle sprain','hamstring strain','calf strain','knee soreness','sprained finger']],[20,['hamstring strain','sprained knee','foot sprain','groin strain','high ankle sprain']],[999,['broken hand','torn ligament in his knee','knee surgery','stress fracture in his foot','torn meniscus']]];
function hurt(s,p,left,what){const d=1+Math.floor(-Math.log(1-random(s)*.999)*(s.injuries==='fewer'?5.5:7.5));left[p.id]=d;const k=INJ_KIND.find(([n])=>d<=n)[1];what[p.id]=k[Math.floor(random(s)*k.length)];}
const injLabel=g=>g<=2?'day-to-day':g<=5?'back in about a week':g<=12?`back in about ${Math.round(g/3.5)} weeks`:g<=30?`back in about ${Math.round(g/14)} month${g<21?'':'s'}`:'out for months';
// The injury report for one team, now: who's out, what it is and about how long
function injuries(s,c){const S=s.season;if(!S||!S.injLeft)return [];return roster(s,c).filter(p=>S.inj[p.id]&&S.injLeft[p.id]).map(p=>({id:p.id,name:p.name,what:S.injWhat[p.id]||'injury',games:S.injLeft[p.id],when:injLabel(S.injLeft[p.id]),missed:S.missed[p.id]||0})).sort((a,b)=>b.games-a.games);}

// ===================== Season stat lines and awards =====================
// The games are simulated from ratings, not box scores, so each player's line is estimated: per-36 rates from his last
// real season (when the game has one), moved by how his offensive and defensive impact has changed since, or from his
// impact and position alone; times his minutes in the rotation. The awards then vote the same way the NBA Hub's award
// odds do (nba/lib/awards.js): MVP, Rookie of the Year, Defensive Player, Sixth Man, Most Improved, All-NBA (three teams
// of five), All-Defense and All-Rookie (two each).
const AW=()=>AwardsLib||(root&&root.Awards)||null;
const R36={PG:4.2,SG:4.8,SF:6.2,PF:8.2,C:11},A36={PG:7.5,SG:4.5,SF:3.5,PF:3,C:2.8},B36={PG:.3,SG:.4,SF:.6,PF:.9,C:1.6};
function est36(p){
 const o=Number.isFinite(p.o)?p.o:impact(p)*.6,d=Number.isFinite(p.d)?p.d:impact(p)*.4,pos=R36[p.pos]!=null?p.pos:'SF',k=p.r36;
 // young players with room to grow get shots beyond what their impact earns (the way rebuilding teams play them)
 const use=p.age<=24&&!k?2.5*clamp((display({o:(p.potential-70)/3.6,d:0})-display(p))/8,0,1.6):0;
 const pts=(k?k.pts+3*(o-k.o):13+3*o)+use,reb=k?k.reb+.5*(d-k.d)+.2*(o-k.o):R36[pos]+.5*d+.2*o,ast=k?k.ast+.55*(o-k.o):A36[pos]+.55*o;
 return {pts:Math.max(2,pts),reb:Math.max(1,reb),ast:Math.max(.3,ast),stl:Math.max(.2,1+.15*d+(/G/.test(pos)?.2:0)),blk:Math.max(.05,B36[pos]+.25*d)};
}
const r1=x=>Math.round(x*10)/10;
// Every rostered player's season so far (or the whole season): games from the simulation, minutes from his team's
// rotation, his team's record. Lines kept for the save: [gp, mpg, ppg, rpg, apg, spg, bpg, o, d].
function seasonLines(s){
 const S=s.season,out=[];if(!S)return out;
 for(const c of Object.keys(s.teams)){
  const r=roster(s,c),rec=S.records[c]||{w:0,l:0},g=rec.w+rec.l;if(!r.length||!g)continue;
  // starters: the rotation's first five, and his team's five best players however the rotation slots them
  const rot=Model.autoRotation(r.map(modelPlayer)),start=new Set(rot.order.slice(0,5).concat(r.slice().sort((x,y)=>impact(y)-impact(x)).slice(0,5).map(p=>p.id)));
  // losing teams give their young players with upside development minutes (up to 8 more a night), taken evenly from
  // everyone else in the rotation. The games use the plain rotation; this only shapes the stat lines.
  if(rec.w/g<.42){const dev=r.filter(p=>p.age<=22&&rot.mins[p.id]>0&&ceilOf(p)-display(p)>=8);let add=0;for(const p of dev){const x=Math.min(8,30-rot.mins[p.id]);if(x>0){rot.mins[p.id]+=x;add+=x;}}
   const rest=r.filter(p=>rot.mins[p.id]>0&&!dev.includes(p)),pool=sum(rest.map(p=>rot.mins[p.id]));if(add&&pool)rest.forEach(p=>{rot.mins[p.id]=Math.max(0,rot.mins[p.id]*(1-add/pool));});}
  const rows=[];
  for(const p of r){
   const gp=S.gp[p.id]||0,mpg=rot.mins[p.id]||0;if(!gp||mpg<4)continue;const e=est36(p),f=mpg/36,m=modelPlayer(p),k=p.r36,pv=s.lines&&s.lines[p.id]||(!s.lines&&k&&k.m?[k.g,k.m,k.pts*k.m/36,k.reb*k.m/36,k.ast*k.m/36,0,0,k.o,k.d]:null);
   out.push({id:p.id,name:p.name,team:c,age:p.age,gp:Math.min(gp,g),tg:g,mpg,ppg:e.pts*f,rpg:e.reb*f,apg:e.ast*f,spg:e.stl*f,bpg:e.blk*f,o:m.o,d:m.d,win:rec.w/g,
    rookie:!!(p.rookie&&p.rookie.year===s.year),starter:start.has(p.id),prev:pv?{gp:pv[0],mpg:pv[1],ppg:pv[2],rpg:pv[3],apg:pv[4],spg:pv[5],bpg:pv[6],o:pv[7],d:pv[8]}:null,
    pPlay:clamp(gp/Math.max(1,g),.3,.97)});rows.push(out.at(-1));
  }
  // a team's lines add up to a real team's night: about 114 points, 44 rebounds and 26 assists (each player weighted by
  // the share of games he played, and for the minutes the rotation covers), so the shots on a bad team go to someone
  const cover=Math.min(1,sum(rows.map(x=>x.mpg*x.gp/g))/240);
  for(const [k,t] of [['ppg',114],['rpg',44],['apg',26]]){const tot=sum(rows.map(x=>x[k]*x.gp/g));if(tot>0){const f=clamp(t*cover/tot,.85,1.25);rows.forEach(x=>x[k]*=f);}}
 }
 return out;
}
const HONOR={mvp:'MVP',dpoy:'Defensive Player of the Year',roy:'Rookie of the Year',smoy:'Sixth Man of the Year',mip:'Most Improved Player'};
function voteAwards(s){
 const A=AW(),L=seasonLines(s);if(!A||!L.length)return null;
 const v=A.vote(L,()=>random(s)),who=id=>{if(!id)return null;const x=L.find(z=>z.id===id);return x?{id,name:x.name,team:x.team}:null;};
 const res={};for(const k of Object.keys(HONOR))res[k]=who(v[k]);
 res.allnba=v.allnba.map(t=>t.map(who).filter(Boolean));res.alldef=v.alldef.map(t=>t.map(who).filter(Boolean));res.allrookie=v.allrookie.map(t=>t.map(who).filter(Boolean));
 const give=(id,a,bump)=>{const p=s.players.find(x=>x.id===id);if(!p)return;p.honors=(p.honors||[]).concat([[s.year,a]]);if(bump)p.market=clamp(p.market*bump,minimum(s,p),maximum(s,p));if(p.team===s.user&&Number.isFinite(p.mood))p.mood=clamp(p.mood+8,0,100);};
 for(const k of Object.keys(HONOR))if(res[k])give(res[k].id,HONOR[k],k==='mvp'?1.12:k==='dpoy'?1.05:k==='smoy'||k==='mip'?1.04:0);
 const nth=['1st','2nd','3rd'];
 res.allnba.forEach((t,i)=>t.forEach(x=>give(x.id,`All-NBA ${nth[i]} team`,[1.08,1.05,1.04][i])));
 res.alldef.forEach((t,i)=>t.forEach(x=>give(x.id,`All-Defense ${nth[i]} team`,0)));
 res.allrookie.forEach((t,i)=>t.forEach(x=>give(x.id,`All-Rookie ${nth[i]} team`,0)));
 s.lines={};for(const x of L)s.lines[x.id]=[x.gp,r1(x.mpg),r1(x.ppg),r1(x.rpg),r1(x.apg),r1(x.spg),r1(x.bpg),Math.round(x.o*100)/100,Math.round(x.d*100)/100];
 const mine=L.filter(x=>x.team===s.user).map(x=>x.id),n=(res.mvp&&mine.includes(res.mvp.id)?6:0)+['dpoy','roy','smoy','mip'].filter(k=>res[k]&&mine.includes(res[k].id)).length*3+res.allnba.flat().filter(x=>mine.includes(x.id)).length*2;
 res.fans=Math.min(8,n);
 log(s,`Awards: MVP ${res.mvp?res.mvp.name:'none'}${res.roy?`, Rookie of the Year ${res.roy.name}`:''}${res.dpoy?`, Defensive Player ${res.dpoy.name}`:''}.`);
 return res;
}
// The races at the deadline (or any time in the season): odds from the same model, a few hundred simulated finishes
function awardOdds(s,sims){
 const A=AW(),L=seasonLines(s);if(!A||!L.length)return null;let x=hash01(`${s.year}:races`)*4294967296>>>0;
 const rng=()=>{x=(x*1664525+1013904223)>>>0;return x/4294967296;};
 const o=A.odds(L,{sims:sims||400,rng}),by=new Map(o.map(z=>[z.id,z]));
 return L.map(l=>({...l,...by.get(l.id)}));
}
// Rose Rule: a rookie-scale player who made All-NBA last season (or twice in the last three), or won MVP or Defensive
// Player of the Year in any of them, can extend for up to 30% of the cap instead of 25%.
function roseRule(s,p){const h=(p.honors||[]).filter(([y])=>y>=s.year-3),nba=h.filter(([,a])=>/^All-NBA/.test(a));return nba.some(([y])=>y===s.year-1)||nba.length>=2||h.some(([,a])=>a==='MVP'||a==='Defensive Player of the Year');}
const rookieMax=(s,p)=>rnd(limits(s.year+1).cap*(roseRule(s,p)?.30:.25));
// ===================== The locker room, the fans and the rivalry =====================
// Mood (your players only): a check each summer and at the deadline. Role: a good player buried in the rotation wants
// more minutes. Winning: veterans who are good (27+, rated 80+) hate losing; young players mind it much less. Pay: a
// player far out-earning his deal on its last two years wants a raise. Four-plus seasons with you buys loyalty. Some
// players are loyal by nature, some are competitors. Unhappy at two checks in a row and rated 78+: he asks for a trade.
// A player who wants out plays a little worse, won't extend, and costs you with the owner and the fans each season you
// keep him.
const RIVALS={SEA:'OKC',OKC:'SEA',LV:'LAL',LAL:'BOS',BOS:'LAL',NYK:'BRK',BRK:'NYK',LAC:'LAL',GSW:'LAL',CHI:'DET',DET:'CHI',MIA:'NYK',PHI:'BOS',DAL:'SAS',SAS:'DAL',HOU:'SAS',PHO:'LAL',POR:'SEA',SAC:'GSW',DEN:'UTA',UTA:'DEN',MIN:'DEN',MEM:'NOP',NOP:'MEM',ATL:'CHO',CHO:'ATL',ORL:'MIA',TOR:'BOS',WAS:'BRK',CLE:'CHI',IND:'CHI',MIL:'CHI'};
function rivalOf(s,c){const r=RIVALS[c];return r&&s.teams[r]&&r!==c?r:null;}
const fansOf=s=>Number.isFinite(s.fans)?s.fans:(s.teams[s.user]&&s.teams[s.user].expansion?62:50);
const fanLabel=f=>f>=80?'Sold out':f>=65?'Buzzing':f>=45?'Behind you':f>=30?'Restless':'Empty seats';
function fanShift(s,d,why){if(!d)return;const f0=fansOf(s);s.fans=clamp(Math.round(f0+d),0,100);if(why)log(s,`Fans ${s.fans>f0?'up':'down'} ${Math.abs(s.fans-f0)}: ${why}.`);}
const traitOf=p=>{const h=hash01(`${p.id}:trait`);return h<.22?'Loyal':h>.82?'Competitor':'';};
const yearsWith=(s,p)=>p.joined&&p.joined.team===p.team?s.year-p.joined.year:s.year-2027;
const clearMood=p=>{delete p.mood;delete p.moodWhy;delete p.sour;delete p.wantsOut;delete p.promise;delete p.talked;};
const moodPay=p=>!Number.isFinite(p.mood)?1:p.mood>=70?.95:p.mood<45?1.08:1;
const moodLabel=m=>m>=70?'Happy':m>=45?'Content':m>=25?'Unhappy':'Miserable';
const expectMin=p=>{const r=display(p);return r>=84?30:r>=79?24:r>=75?18:0;};
function moodCheck(s,when){
 const c=s.user,r=roster(s,c);if(!r.length)return [];
 const mins=Model.autoRotation(r.map(modelPlayer)).mins;
 const rec=when==='deadline'&&s.season?s.season.records[c]:(s.history.at(-1)||{records:{}}).records[c];
 const pct=rec&&rec.w+rec.l?rec.w/(rec.w+rec.l):null,news=[];
 for(const p of r){
  const why=[],t=traitOf(p),want=expectMin(p),got=mins[p.id]||0;let m=58;
  const short=want&&got<want-5;
  if(short){m-=18;why.push(`wants a bigger role (${got} minutes a night, expects ${want}+)`);}else if(want)m+=5;
  if(p.promise&&p.promise.year<s.year&&when==='summer'){if(short){m-=22;why.unshift('you broke your promise of a bigger role');}else m+=8;delete p.promise;}
  else if(p.promise&&p.promise.year===s.year&&short)m+=18;
  if(pct!=null){const vet=p.age>=27&&display(p)>=80,k=t==='Loyal'?.55:t==='Competitor'?1.4:1;
   m-=(pct<.35?(vet?30:p.age>=25?8:2):pct<.45?(vet?12:3):0)*k;m+=pct>=.6?12:pct>=.5?5:0;
   if(vet&&pct<.45)why.push(pct<.35?'tired of losing':'wants to win now');}
  if(p.market-p.salary>=10&&p.market>p.salary*1.5&&p.years<=2){m-=8;why.push('wants a raise');}
  if(yearsWith(s,p)>=4)m+=8;if(t==='Loyal')m+=6;
  const prev=Number.isFinite(p.mood)?p.mood:60,next=clamp(Math.round(prev*.35+m*.65),0,100);
  p.mood=next;p.moodWhy=why.slice(0,2);p.sour=next<45?(p.sour||0)+1:0;
  // a free agent who chose you gives it two seasons before asking out (he knew what he signed up for)
  if(!p.wantsOut&&p.sour>=2&&display(p)>=78&&!(p.joined&&p.joined.fa&&p.joined.team===p.team&&s.year-p.joined.year<2)){p.wantsOut=true;news.push(p);log(s,`${p.name} asked the ${s.teams[c].name} for a trade (${why[0]||'unhappy'}).`);}
  else if(p.wantsOut&&next>=50){p.wantsOut=false;log(s,`${p.name} has dropped his trade request.`);}
 }
 return news;
}
// Talk to a player who wants out, once a season. Loyal players and buzzing crowds help.
function talk(s,id){
 const p=s.players.find(x=>x.id===id);if(!p||p.team!==s.user||!p.wantsOut)return {ok:false,why:'He hasn\'t asked for a trade.'};
 if(p.talked===s.year)return {ok:false,why:`You already talked to ${p.name} this season.`};
 p.talked=s.year;const odds=clamp(.3+(fansOf(s)-50)/150+(traitOf(p)==='Loyal'?.25:traitOf(p)==='Competitor'?-.1:0),.1,.7);
 if(random(s)<odds){p.wantsOut=false;p.sour=0;p.mood=Math.max(p.mood||0,50);log(s,`${p.name} took back his trade request after a sit-down with the front office.`);return {ok:true,why:`${p.name} is staying. He took back his trade request, for now.`};}
 p.mood=Math.max(0,(p.mood||30)-5);fanShift(s,-2,`${p.name}'s camp went public with his trade request`);return {ok:true,why:`It didn't work. ${p.name} still wants out, and his agent told the press.`};
}
// Promise a bigger role: he's happier now; if he's still buried next summer, it backfires.
function promise(s,id){
 const p=s.players.find(x=>x.id===id);if(!p||p.team!==s.user)return {ok:false,why:'Not your player.'};
 if(p.promise)return {ok:false,why:'You already promised him.'};
 p.promise={year:s.year};p.mood=clamp((p.mood??50)+15,0,100);p.sour=0;if(p.wantsOut&&p.mood>=50)p.wantsOut=false;
 log(s,`You promised ${p.name} a bigger role.`);return {ok:true,why:`${p.name} is happier. Get him the minutes by next summer, or it backfires.`};
}
// Fans: up with wins over the owner's target, the playoffs, stars and beating your rival; down with losing, players
// who want out and trading away the ones they love. They drift back toward the middle each year.
function fanSeason(s,records,playoffs,riv,awards){
 const c=s.user,f0=fansOf(s),w=records[c].w,g=s.goal&&s.goal.year===s.year?s.goal.target:41,r=roster(s,c),parts=[];
 const add=(v,t)=>{v=Math.round(v);if(v){parts.push([t,v]);}return v;};
 let d=add((w-g)*.9,w>=g?'beat the target':'fell short of the target')+add((w-41)*.25,w>=41?'a winning season':'a losing season')+add(playoffs.seeds.includes(c)?8:0,'made the playoffs')+add(playoffs.champ===c?15:0,'won the title');
 if(riv&&riv.w+riv.l)d+=add(riv.w>riv.l?5:riv.w<riv.l?-3:0,`${riv.w>riv.l?'won':riv.w<riv.l?'lost':'split'} the season series with the ${s.teams[riv.team].name.split(' ').pop()}`);
 d+=add(Math.min(6,2*r.filter(p=>display(p)>=85).length),'stars on the roster');
 d+=add(-4*r.filter(p=>p.wantsOut).length,'a player who wants out');
 if(awards&&awards.fans)d+=add(awards.fans,'awards for your players');
 if(s.teams[c].expansion&&s.year<=2028)d+=add(4,'new-team excitement');
 const after=clamp(Math.round(f0+d-(f0-50)*.15),0,100);s.fans=after;
 return {before:f0,after,parts};
}
// Your assistant GM handles the routine: options and qualifying offers (the computer GMs' rules), second-round picks,
// your lesser free agents, cuts down to 15 and filling to 14. He leaves the big calls to you: first-round picks,
// free agents rated 80+, offer sheets and trade requests.
function assistant(s){
 if(s.phase!=='offseason')return {ok:false,why:'Your assistant works the offseason. At the deadline, trades are your call.'};
 const c=s.user,did=[],left=[];waiting(s);
 for(const o of [...(s.options||[])]){const p=s.players.find(x=>x.id===o.player);if(!p)continue;const keep=p.market>=p.salary*.85||p.age<=23||p.age<=25&&(p.ovr>=62||p.potential>=70);optionDecide(s,p.id,keep);did.push(`${keep?'picked up':'declined'} ${p.name}'s team option`);}
 for(const p of s.players.filter(p=>p.qoPending&&p.rights===c&&!p.team)){const yes=display(p)>=72||p.age<=24&&p.potential>=72;qualify(s,p.id,yes);did.push(yes?`qualified ${p.name}`:`let ${p.name} go unrestricted`);}
 while(draftOn(s)){const x=onClock(s);if(x.owner!==c){const n0=s.draft.made.length;draftSim(s,false,false);if(draftOn(s))did.push(`ran the draft to your pick at No. ${onClock(s).slot} (${s.draft.made.length-n0} picks)`);continue;}if(x.round===1){left.push(`your pick at No. ${x.slot}`);break;}const pr=bestScouted(s);draftPick(s,pr.id);did.push(`drafted ${pr.n} at No. ${x.slot}`);}
 if(!draftOn(s)){
  for(const p of s.players.filter(p=>!p.team&&p.rights===c&&!p.twoWay&&!p.qoPending&&!s.offers.some(o=>o.player===p.id)).sort((a,b)=>impact(b)-impact(a))){
   const r=display(p);if(p.wantsOut){if(renounce(s,c,p.id).ok)did.push(`let ${p.name} go (he asked out and won't re-sign)`);continue;}if(r>=80){left.push(`re-signing ${p.name}`);continue;}
   const prospect=p.age<=24&&p.potential>=74;
   const y=p.age<28?3:p.age<32?2:1,a=Math.ceil(ask(s,p,c,y)*10)/10;
   if((r>=74&&p.age<=31||prospect)&&roster(s,c).length<15&&payroll(s,c)+a<=budget(s,c)&&!signCheck(s,c,p,a,y)&&sign(s,c,p.id,a,y).ok){did.push(`re-signed ${p.name} (${y} yr${y===1?'':'s'}, $${a.toFixed(1)}M)`);continue;}
   if(r>=74||prospect){left.push(`${p.name}, who doesn't fit at his price`);continue;}
   if(renounce(s,c,p.id).ok)did.push(`let ${p.name} go`);
  }
  if(s.offers.some(o=>o.owner===c))left.push('offer sheets for your players');
  while(roster(s,c).length>15){const x=cutList(s,c)[0];if(!x||!release(s,c,x.id).ok)break;did.push(`waived ${x.name}${x.free?'':` ($${x.owed.toFixed(1)}M owed)`}`);}
  if(roster(s,c).length+s.offers.filter(o=>o.bidder===c).length<14){const f=fillNeeds(s,c);if(/^Signed/.test(f.why))did.push(f.why.replace(/^Signed/,'signed').replace(/\.$/,''));const a=autofill(s,c);if(/^Signed/.test(a.why))did.push(a.why.replace(/^Signed \d+ at the minimum: /,'filled at the minimum with ').replace(/\.$/,''));}
 }
 for(const p of roster(s,c).filter(p=>p.rookieScale&&p.years===1&&display(p)>=70))left.push(`a rookie extension for ${p.name}`);
 for(const p of roster(s,c).filter(p=>p.wantsOut))left.push(`${p.name}'s trade request`);
 s.assist={year:s.year,day:s.day,did,left};
 const yours=left.length?` Still your call: ${left.slice(0,3).join('; ')}${left.length>3?` and ${left.length-3} more`:''}.`:'';
 return {ok:true,why:did.length?`Your assistant handled ${did.length} thing${did.length===1?'':'s'}.${yours}`:left.length?`Nothing routine left.${yours}`:'Nothing to do. Play when ready.'};
}
// ===================== The owner's three-year plan =====================
// Every three years the owner asks for a plan. It sets how far he'll spend, how he judges each season and what he
// expects by year three. A rebuild buys patience; win-now buys the tax bill and a short leash.
const PLANS={
 rebuild:{name:'Rebuild',spend:'tax',pitch:'Patience for two years, then a real team.',years:'Years one and two: a target 7 wins below your projection, and misses count half. Year three: your projection minus 2.',by:'A .500 season or a playoff spot',bonus:15,po:6},
 climb:{name:'Steady climb',spend:'apron',pitch:'Get a little better every year.',years:'Each year: your projection minus 2.',by:'A playoff spot',bonus:12,po:6},
 win:{name:'Win now',spend:'all-in',pitch:'Spend what it takes. He wants games in May.',years:'Each year: your projection, at least 44. Misses count half again as much.',by:'A playoff series win in any of the three seasons',bonus:20,po:8}};
const SPEND_RANK={tax:0,apron:1,'all-in':2};
function planYear(s){const p=s.plan;return p&&s.year>=p.start&&s.year<=p.start+2?s.year-p.start+1:0;}
function planOffer(s){if(s.phase!=='offseason'||planYear(s))return null;const proj=projWins(s,s.user);return {proj,options:Object.entries(PLANS).map(([kind,p])=>({kind,...p,first:planTarget(s,proj,kind,1)}))};}
function planTarget(s,proj,kind,y){if(kind==='rebuild')return Math.max(12,y<3?proj-7:proj-2);if(kind==='win')return Math.max(44,proj);return Math.max(12,proj-2);}
function choosePlan(s,kind){
 if(!PLANS[kind])return {ok:false,why:'Pick one of the three plans.'};if(planYear(s))return {ok:false,why:'You already have a plan. The owner asks again when it ends.'};if(s.phase!=='offseason')return {ok:false,why:'The owner sets plans in the offseason.'};
 const P=PLANS[kind];s.plan={kind,start:s.year,log:[],hit:false};s.teams[s.user].spend=P.spend;
 log(s,`Owner's plan for ${s.year}-${String(s.year+3).slice(2)}: ${P.name}. ${P.by}.`);
 return {ok:true,why:`${P.name}: ${P.by.charAt(0).toLowerCase()+P.by.slice(1)}. Spending is set to match.`};
}
// The most the plan lets you spend (and setting it lower is always fine)
function spendCap(s){const y=planYear(s);return y?PLANS[s.plan.kind].spend:'all-in';}
function projWins(s,c){const codes=Object.keys(s.teams),m=sum(codes.map(x=>strength(s,x)))/codes.length;return clamp(Math.round(41+2.6*(strength(s,c)-m)),8,70);}
function judge(s,records,playoffs,fan){
 const g=s.goal;if(!g||g.year!==s.year)return;
 const w=records[s.user].w,delta=w-g.target,po=playoffs.seeds.includes(s.user),champ=playoffs.champ===s.user;
 const py=planYear(s),pl=py?s.plan:null,P=pl?PLANS[pl.kind]:null,lab=playoffLabel(playoffs,s.user),series=po&&!/first round|Made the playoffs/.test(lab);
 const counted=delta<0&&pl?(pl.kind==='rebuild'&&py<3?delta*.5:pl.kind==='win'?delta*1.5:delta):delta;
 const before=s.trust??60,unhappy=roster(s,s.user).filter(p=>p.wantsOut).length,crowd=fan?Math.round((fan.after-50)*.12):0,pat=patience(s);
 // the three-year milestone
 let plan=null;if(pl){if(series)pl.hit=pl.hit||pl.kind==='win';if(py===3){const hit=pl.kind==='rebuild'?w>=41||po:pl.kind==='climb'?po:pl.hit||series;plan={hit,bonus:hit?P.bonus:-P.bonus,name:P.name,by:P.by};pl.result=plan;}}
 const raw=counted*2.5+(po?(P?P.po:6):0)+(champ?20:0)+crowd-3*unhappy+(plan?plan.bonus:0);
 s.trust=clamp(Math.round(before+(raw<0?raw*pat.miss:raw)),0,100);
 if(pl)pl.log.push({year:s.year,w,target:g.target,after:s.trust});
 g.result={w,delta,before,after:s.trust,crowd,unhappy,fans:fan||null,plan};
 if(plan)log(s,`The ${plan.name.toLowerCase()} plan is over. ${plan.by}: ${plan.hit?'done':'missed'}. Job security ${plan.bonus>0?'+':''}${plan.bonus}.`);
 if(s.trust<pat.fire){s.fired=true;log(s,`The owner fired the GM of the ${s.teams[s.user].name} after a ${w}-win season (target: ${g.target}).`);}
 else log(s,`Owner review: ${w} wins against a target of ${g.target}. Job security ${before} → ${s.trust}.`);
}
// Free agency on autopilot: sign the best player you can afford at your thinnest position, then the next, up to 14
function fillNeeds(s,c){
 if(s.phase!=='offseason'||draftOn(s))return {ok:false,why:'Free agency is closed.'};
 const POS=['PG','SG','SF','PF','C'],signed=[];
 for(let k=0;k<6;k++){
  const r=roster(s,c);if(r.length+s.offers.filter(o=>o.bidder===c).length>=14)break;
  const cnt=Object.fromEntries(POS.map(x=>[x,r.filter(p=>p.pos===x).length])),order=POS.slice().sort((a,b)=>cnt[a]-cnt[b]);
  let done=false;
  for(const need of order.slice(0,2)){
   const cands=s.players.filter(p=>!p.team&&!p.twoWay&&p.pos===need&&!(p.rfa&&p.rights&&p.rights!==c)&&!s.offers.some(o=>o.player===p.id)).sort((a,b)=>impact(b)-impact(a)).slice(0,30);
   for(const p of cands){const y=p.age<28?3:p.age<32?2:1,sal=Math.ceil(ask(s,p,c,y)*10)/10;if(signCheck(s,c,p,sal,y))continue;if(sign(s,c,p.id,sal,y).ok){signed.push(`${p.name} (${need})`);done=true;break;}}
   if(done)break;
  }
  if(!done)break;
 }
 return {ok:true,why:signed.length?`Signed ${signed.join(', ')}.`:'No one at your thinnest spots fits your cap right now. Try the minimum fill.'};
}
// Move the market to its next stage, a market day at a time (other teams sign players every day). Stops early when an
// offer sheet for one of your players needs your answer.
function advanceStage(s){
 const st=marketStage(s);if(!st.next)return {ok:false,why:'Free agency is at training camp. Unsigned players are still there to sign until you play.'};
 let r={ok:true};while(s.day<st.next.day){r=advance(s);if(!r.ok||/needs your decision/.test(r.why||''))return r;}
 return {ok:true,why:`${st.next.label}. Asking prices are down ${marketStage(s).drop}% from opening day.`};
}
function simulate(s,stop){
 if(s.phase==='deadline')return playOn(s);
 if(s.phase!=='offseason')return {ok:false,why:'This season has already been played.'};
 if(draftOn(s))return {ok:false,why:'Finish the draft first.'};
 const w=waiting(s);if(w)return {ok:false,why:w};
 // Restricted free agents nobody signed take their qualifying offers: one year, then unrestricted
 for(const p of s.players.filter(p=>!p.team&&p.rfa&&p.qoMade&&p.rights&&s.teams[p.rights]&&!s.offers.some(o=>o.player===p.id))){if(roster(s,p.rights).length>=15)continue;const c=p.rights;p.team=c;p.salary=p.qo;p.years=1;p.schedule=[];p.rights=null;p.hold=0;p.rfa=false;p.rfaEligible=false;p.qoMade=false;p.newUntil=s.day+90;if(c===s.user)log(s,`${p.name} accepted your qualifying offer: one year at $${p.qo.toFixed(1)}M, then he's an unrestricted free agent.`);}
 if(s.offers.some(o=>o.owner===s.user))return {ok:false,why:'Answer the offer sheets for your players before playing.'};
 // Every other pending offer sheet gets decided now, the way the computer GMs decide them on market days
 for(const o of [...s.offers]){const p=s.players.find(x=>x.id===o.player);resolve(s,o.player,payroll(s,o.owner)+o.salary<=budget(s,o.owner)&&p.market*1.2>=o.salary&&roster(s,o.owner).length<15);}
 if(roster(s,s.user).length<14)return {ok:false,why:'An offer sheet was matched, so you need another player to reach 14.'};
 if(roster(s,s.user).length>15)return {ok:false,why:'Your roster exceeds 15 players. Waive or trade surplus players first.'};
 if(roster(s,s.user).length<14)return {ok:false,why:'Sign at least 14 players before playing.'};
 {let n=0;for(const c of Object.keys(s.teams)){if(c===s.user)continue;while(roster(s,c).length<14){const p=s.players.filter(x=>!x.team&&!x.twoWay&&!(x.rfa&&x.rights&&x.rights!==c)&&!s.offers.some(o=>o.player===x.id)).sort((a,b)=>impact(b)-impact(a))[0];if(!p)break;p.team=c;p.salary=minimum(s,p);p.years=1;p.schedule=[];p.opt=null;p.rights=null;p.hold=0;p.rfa=false;p.rfaEligible=false;p.qoMade=false;p.tenure=0;p.newUntil=s.day+90;n++;}}if(n)log(s,`Before the season, ${n} unsigned free agent${n===1?'':'s'} took minimum deals to fill out rosters.`);}
 const codes=Object.keys(s.teams);for(const c of codes){while(roster(s,c).length>15){const surplus=roster(s,c).sort((a,b)=>a.ovr-b.ovr)[0];release(s,c,surplus.id);}while(roster(s,c).length<14){const i=s.players.length;s.players.push({id:`replacement-${s.year}-${i}`,name:`Replacement ${i}`,team:c,age:25,pos:['PG','SG','SF','PF','C'][i%5],ovr:60,o:-1.7,d:-1.1,h:.85,yos:3,potential:62,salary:minimum(s,{yos:3}),years:1,schedule:[],market:limits(s.year).min,tenure:0});}}
 if(!planYear(s)){choosePlan(s,'climb');log(s,`You didn't pick a plan, so the owner set a steady climb.`);}
 if(!s.goal||s.goal.year!==s.year)s.goal={year:s.year,target:planTarget(s,projWins(s,s.user),s.plan.kind,planYear(s))};
 const records={};codes.forEach(c=>records[c]={w:0,l:0});
 const missed={},inj={},gp={},injLeft={},injWhat={};s.players.forEach(p=>{missed[p.id]=0;gp[p.id]=0;const h=clamp(p.h??.85,.4,.96);inj[p.id]=s.injuries==='off'?false:random(s)>1-(1-h)*injRate(s);if(inj[p.id])hurt(s,p,injLeft,injWhat);});
 // Each team plays every other team twice (once in each half), then the extra rounds that make 82, split between the
 // halves; each half is shuffled. Every team reaches the deadline with the same number of games (or one off).
 const one=[],two=[],extra=(82-2*(codes.length-1))/2;
 for(let i=0;i<codes.length;i++)for(let j=i+1;j<codes.length;j++){one.push([codes[i],codes[j]]);two.push([codes[j],codes[i]]);}
 for(let d=1;d<=extra;d++)for(let i=0;i<codes.length;i++)(d<=Math.floor(extra/2)?one:two).push([codes[i],codes[(i+d)%codes.length]]);
 const mix=g=>{for(let i=g.length-1;i>0;i--){const j=Math.floor(random(s)*(i+1));[g[i],g[j]]=[g[j],g[i]];}return g;};
 const games=mix(one).concat(mix(two));
 s.season={games,i:0,half:one.length,records,missed,gp,inj,injLeft,injWhat,injNews:[]};
 return playOn(s,stop);
}
function playOn(s,stop){
 const S=s.season,codes=Object.keys(s.teams),{records,missed,gp,inj}=S;
 let counting=true;
 const injLeft=S.injLeft||(S.injLeft={}),injWhat=S.injWhat||(S.injWhat={}),news=S.injNews||(S.injNews=[]);
 function today(c){const out=new Set();for(const p of roster(s,c)){if(inj[p.id]==null){inj[p.id]=false;missed[p.id]=0;gp[p.id]=0;}const h=clamp(p.h??.85,.4,.96);if(s.injuries!=='off'){if(inj[p.id]){injLeft[p.id]=(injLeft[p.id]||1)-1;if(injLeft[p.id]<=0){inj[p.id]=false;delete injLeft[p.id];delete injWhat[p.id];}}else if(random(s)<injRate(s)*(1-h)/(h*8)){inj[p.id]=true;hurt(s,p,injLeft,injWhat);if(c===s.user&&counting&&injLeft[p.id]>=6)news.push({id:p.id,name:p.name,what:injWhat[p.id],games:injLeft[p.id],g:records[c].w+records[c].l});}}if(inj[p.id]){out.add(p.id);if(counting)missed[p.id]++;}else if(counting)gp[p.id]++;}return strength(s,c,p=>!out.has(p.id));}
 const rv=S.rv!==undefined?S.rv:(S.rv=rivalOf(s,s.user));
 function game(a,b){const margin=today(a)-today(b)+1.5+Model.gauss(()=>random(s))*12;const win=margin>0?a:b;records[win].w++;records[win===a?b:a].l++;if(rv&&(a===s.user&&b===rv||b===s.user&&a===rv)){S.riv=S.riv||{team:rv,w:0,l:0};win===s.user?S.riv.w++:S.riv.l++;}}
 const end=stop==='deadline'?(S.half||Math.floor(S.games.length/2)):S.games.length;
 while(S.i<end){const [a,b]=S.games[S.i++];game(a,b);}
 if(S.i<S.games.length){
  if(s.phase!=='deadline'){s.phase='deadline';moodCheck(s,'deadline');}
  const r=records[s.user],rank=1+codes.filter(c=>records[c].w>r.w).length;
  log(s,`Trade deadline: the ${s.teams[s.user].name} are ${r.w}-${r.l}, ${rank}${rank%100>=11&&rank%100<=13?'th':['th','st','nd','rd'][rank%10]||'th'} in the league.`);
  return {ok:true,deadline:true,why:`The trade deadline: you're ${r.w}-${r.l} at the break.`};
 }
 const ranked=codes.slice().sort((a,b)=>records[b].w-records[a].w||random(s)-.5);
 counting=false; // games played and missed are regular-season numbers
 // Playoffs: the top 16 records, 1 vs. 16, best of seven, home court to the better seed
 const pgame=(a,b)=>today(a)-today(b)+1.5+Model.gauss(()=>random(s))*12>0;
 const series=(a,b)=>{let wa=0,wb=0,g=0;while(wa<4&&wb<4){const home=[0,1,4,6].includes(g)?a:b;const aw=home===a?pgame(a,b):!pgame(b,a);aw?wa++:wb++;g++;}return [a,b,wa,wb];};
 let field=[0,15,7,8,3,12,4,11,1,14,6,9,2,13,5,10].map(i=>ranked[i]).filter(Boolean);const rounds=[];
 while(field.length>1){const r=[],next=[];for(let i=0;i<field.length;i+=2){const x=series(field[i],field[i+1]);r.push(x);next.push(x[2]===4?x[0]:x[1]);}rounds.push(r);field=next;}
 const playoffs={seeds:ranked.slice(0,16),rounds,champ:field[0]};
 const awards=voteAwards(s);
 const fan=fanSeason(s,records,playoffs,S.riv,awards);judge(s,records,playoffs,fan);
 const rs=rv&&rounds.flat().find(x=>x[0]===s.user&&x[1]===rv||x[1]===s.user&&x[0]===rv);
 const avail={},miss={};for(const id of Object.keys(gp))if(s.players.some(p=>p.id===id)){avail[id]=gp[id];miss[id]=missed[id];}
 const lost=roster(s,s.user).map(p=>({id:p.id,name:p.name,missed:miss[p.id]||0})).filter(x=>x.missed>=5).sort((a,b)=>b.missed-a.missed).slice(0,5);
 s.mine=(s.mine||[]).concat([{year:s.year,team:s.user,w:records[s.user].w,l:records[s.user].l,po:playoffLabel(playoffs,s.user),fans:fansOf(s),trust:s.trust??60,lines:roster(s,s.user).map(p=>{const l=s.lines&&s.lines[p.id];return l?[p.id,p.name,l[0],l[2],l[3],l[4]]:null;}).filter(Boolean),lost,injuries:sum(lost.map(x=>x.missed))}]);
 delete s.season;
 s.history.push({year:s.year,records:copy(records),availability:avail,missed:miss,leader:ranked[0],playoffs,awards:awards?(({fans,...a})=>a)(awards):null,riv:S.riv||(rv?{team:rv,w:0,l:0}:null),rivPO:rs?{w:rs[0]===s.user?rs[2]:rs[3],l:rs[0]===s.user?rs[3]:rs[2]}:null});if(S.riv&&S.riv.w+S.riv.l)log(s,`${S.riv.w>S.riv.l?'You won':S.riv.w<S.riv.l?'You lost':'You split'} the season series with the ${s.teams[S.riv.team].name}, ${S.riv.w}-${S.riv.l}.`);s.phase='results';codes.forEach(c=>s.teams[c].taxHistory.push(payroll(s,c)>limits(s.year).tax));log(s,`Season finished. ${s.teams[ranked[0]].name} had the best record; the ${s.teams[playoffs.champ].name} won the title.`);return {ok:true};
}
function validate(s,data){if(!s||s.version!==1||!s.teams||!Array.isArray(s.players)||!s.teams[s.user]||!Array.isArray(s.offers)||!Array.isArray(s.history)||!Array.isArray(s.log)||!Number.isInteger(s.year)||s.year<2027||s.year>2200||!Number.isFinite(s.day))throw Error('Unsupported or invalid save.');for(const [c,t] of Object.entries(s.teams)){if(!/^[A-Z]{2,4}$/.test(c)||typeof t.name!=='string'||!Array.isArray(t.assets)||!Array.isArray(t.taxHistory))throw Error('Invalid team data.');}const ids=new Set();for(const p of s.players){if(typeof p.id!=='string'||ids.has(p.id)||typeof p.name!=='string'||p.team&&!s.teams[p.team]||!Number.isFinite(p.salary)||p.salary<0||!Number.isFinite(p.ovr)||!Array.isArray(p.schedule))throw Error('Invalid roster data.');ids.add(p.id);}for(const o of s.offers)if(!ids.has(o.player)||!s.teams[o.bidder]||!s.teams[o.owner])throw Error('Invalid offer sheet.');if(!['offseason','results','deadline'].includes(s.phase)||s.day<0||!Number.isInteger(s.day))throw Error('Invalid season phase.');
 for(const p of s.players){if(!Number.isInteger(p.years)||p.years<0||p.years>20||p.team&&p.years<1||!Number.isFinite(p.age)||p.age<16||p.schedule.some(v=>!Number.isFinite(v)||v<0)||p.rights&&!s.teams[p.rights])throw Error('Invalid contract data.');}
 // Everything else a save carries is shown in the page, so it has to be the plain numbers and text the game itself writes.
 const num=v=>Number.isFinite(v),count=v=>Number.isInteger(v)&&v>=0,obj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
 for(const h of s.history){if(!obj(h)||!Number.isInteger(h.year)||!obj(h.records)||Object.entries(h.records).some(([c,r])=>!s.teams[c]||!obj(r)||!count(r.w)||!count(r.l))||[h.availability,h.missed].some(m=>m!=null&&(!obj(m)||!Object.values(m).every(num))))throw Error('Invalid season history.');}
 for(const t of Object.values(s.teams)){if((t.deadContracts||[]).some(d=>!obj(d)||typeof d.name!=='string'||!num(d.salary)||!Number.isInteger(d.years)||d.schedule!=null&&(!Array.isArray(d.schedule)||!d.schedule.every(num)))||t.assets.some(a=>!obj(a)||['year','round','cash'].some(k=>a[k]!=null&&!num(a[k]))))throw Error('Invalid team data.');}
 for(const o of s.offers)if(!num(o.salary)||!Number.isInteger(o.years)||!Number.isInteger(o.expires))throw Error('Invalid offer sheet.');
 if(s.log.some(x=>!obj(x)||!Number.isInteger(x.year)||!Number.isInteger(x.day)||typeof x.text!=='string'))throw Error('Invalid news log.');
 if(s.phase==='deadline'){const S=s.season,maps=S&&[S.missed,S.gp,S.inj];if(!obj(S)||!Array.isArray(S.games)||!Number.isInteger(S.i)||S.i<0||S.i>S.games.length||S.games.some(g=>!Array.isArray(g)||g.length!==2||!s.teams[g[0]]||!s.teams[g[1]])||!obj(S.records)||Object.entries(S.records).some(([c,r])=>!s.teams[c]||!obj(r)||!count(r.w)||!count(r.l))||maps.some(m=>!obj(m)))throw Error('Invalid season in progress.');}
 if(s.dev!=null){const row=x=>obj(x)&&typeof x.id==='string'&&typeof x.name==='string'&&Number.isInteger(x.before)&&Number.isInteger(x.after)&&Number.isInteger(x.age)&&(x.team==null||s.teams[x.team]);if(!obj(s.dev)||!Number.isInteger(s.dev.year)||!['mine','risers','fallers'].every(k=>Array.isArray(s.dev[k])&&s.dev[k].every(row)))throw Error('Invalid development report.');}
 if(s.goal!=null&&(!obj(s.goal)||!Number.isInteger(s.goal.year)||!Number.isInteger(s.goal.target)||s.goal.result!=null&&(!obj(s.goal.result)||!['w','delta','before','after'].every(k=>Number.isFinite(s.goal.result[k])))))throw Error('Invalid owner goal.');
 if(s.trust!=null&&!Number.isFinite(s.trust))throw Error('Invalid job security.');
 if(s.plan!=null&&(!obj(s.plan)||!PLANS[s.plan.kind]||!Number.isInteger(s.plan.start)||!Array.isArray(s.plan.log)))throw Error('Invalid owner plan.');
 if(s.scout!=null&&(!obj(s.scout)||!Number.isInteger(s.scout.year)||!count(s.scout.left)||!obj(s.scout.seen)||Object.values(s.scout.seen).some(v=>!count(v)||v>3)||s.scout.cls!=null&&(!Array.isArray(s.scout.cls)||s.scout.cls.some(p=>!obj(p)||typeof p.n!=='string'||!Number.isInteger(p.rank)))))throw Error('Invalid scouting.');
 if(s.fans!=null&&!(Number.isFinite(s.fans)&&s.fans>=0&&s.fans<=100))throw Error('Invalid fan rating.');if(s.settings!=null&&(!obj(s.settings)||s.settings.difficulty!=null&&!DIFF[s.settings.difficulty]||s.settings.growth!=null&&!GROWTH[s.settings.growth]||s.settings.owner!=null&&!PATIENCE[s.settings.owner]||s.settings.cap!=null&&!CAPG[s.settings.cap]||s.settings.capFrom!=null&&!Number.isInteger(s.settings.capFrom)||s.settings.hide!=null&&typeof s.settings.hide!=='boolean'))throw Error('Invalid settings.');
 if(s.cpu!=null){const ok=k=>typeof k==='string'&&/^\d{4}-[12]-[A-Z]{2,4}$/.test(k);if(!obj(s.cpu)||typeof s.cpu.key!=='string'||!Array.isArray(s.cpu.offers)||s.cpu.offers.some(o=>!obj(o)||!s.teams[o.team]||!Array.isArray(o.give)||!Array.isArray(o.get)||!Array.isArray(o.picks)||o.give.concat(o.get).some(id=>!ids.has(id))||!o.picks.every(ok)||!num(o.gain)))throw Error('Invalid trade offers.');}
 // options, qualifying offers and draft-day offers are shown in the page too
 for(const p of s.players){if(p.opt!=null&&(!obj(p.opt)||Object.entries(p.opt).some(([y,k])=>!/^\d{4}$/.test(y)||!['PO','TO'].includes(k))))throw Error('Invalid contract options.');if(p.qo!=null&&!num(p.qo))throw Error('Invalid qualifying offer.');}
 if(s.options!=null&&(!Array.isArray(s.options)||s.options.some(o=>!obj(o)||!ids.has(o.player)||o.kind!=='TO'||!num(o.salary))))throw Error('Invalid option decisions.');
 if(s.draft&&s.draft.td&&(!obj(s.draft.td)||!Number.isInteger(s.draft.td.slot)||!Array.isArray(s.draft.td.offers)||s.draft.td.offers.some(o=>!obj(o)||!s.teams[o.team]||!Number.isInteger(o.slot)||!Array.isArray(o.picks)||o.picks.some(k=>typeof k!=='string'||!/^\d{4}-[12]-[A-Z]{2,4}$/.test(k))||!num(o.value)||!num(o.mine)||o.target!=null&&typeof o.target!=='string')))throw Error('Invalid draft offers.');
 if(s.modelVersion!==2&&data){for(const p of s.players){const raw=data.find(x=>(x.key||x.t+'|'+x.n)===p.id);if(raw){const delta=(p.ovr-(raw.ovr||p.ovr))/3.6;p.o=raw.o+delta*.6;p.d=raw.d+delta*.4;p.h=raw.h??.85;p.ovr=Model.ovr(p);}}s.modelVersion=2;}
 if(!s.injuries)s.injuries='normal';if(!['normal','fewer','off'].includes(s.injuries))throw Error('Invalid injury setting.');return configure(s);}
const api={configure,PATIENCE,CAPG,PLANS,planOffer,choosePlan,planYear,spendCap,scout,scoutView,scoutClass,bestScouted,openScouting,SCOUT_N,injuries,injLabel,playoffLabel,trimHistory,migrateTrim,suitors,tpesOf,justAcquired,migrate,roleMarket,seasonLines,awardOdds,est36,roseRule,rookieMax,assistant,talk,promise,moodCheck,rivalOf,fansOf,fanLabel,traitOf,moodLabel,yearsWith,qualifyEvery,packagesFor,makePackage,tradeFinder,projWins,fillNeeds,cpuOffers,shopOffers,acceptOffer,extend,extendPreview,extAsk,cutList,marketStage,advanceStage,floorPrice,offerRead,yearsFactor,draftUpOffers,tradeUp,stepienGap,draftOffers,tradeDown,optionDecide,qualify,waiting,qoAmount,pickValue,tradablePick,draftOn,onClock,draftAvail,draftPick,draftSim,ownedPicks,pickOwner,rookieNow,rookieCeil,autofill,display,tier,impact,strength,contractSchedule,minimum,maximum,preview,signingRoute,seed,limits,roster,payroll,capUsed,tax,outlook,budget,financial,ask,sign,resolve,renounce,release,evaluateTrade,trade,advance,simulate,rollover,validate,copy};if(typeof module!=='undefined')module.exports=api;else root.Dynasty=api;
})(typeof window!=='undefined'?window:globalThis);
