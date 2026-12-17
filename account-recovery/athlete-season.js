'use strict';

// O publicador inclui a mesma política de temporadas usada na página.
const {existsSync} = require('node:fs');
const {join} = require('node:path');
require(existsSync(join(__dirname,'season-policy.js')) ? './season-policy.js' : '../season-policy.js');
const seasons = globalThis.DHNDSeasons;
const ROOT = 'dhpe_v25_final_stable_fix';
const rows = value => Object.values(value || {}).filter(x => x && typeof x === 'object');
const visible = item => item.public !== false && item.published !== false && item.hidden !== true &&
    item.draft !== true && item.private !== true && item.deleted !== true && item.status !== 'DRAFT';
const scalarText = (v,n=100) => {
    if (!['string','number'].includes(typeof v)) return '';
    return String(v).replace(/[<>"'\x00-\x1f\x7f\x60\\]/g,'').trim().slice(0,n);
};
function publicText(value,n) {
    if (!['string','number'].includes(typeof value)) return '';
    const clean=String(value).replace(/\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}/g,'').replace(/[^\s@]+@[^\s@]+/g,'');
    return scalarText(clean,n);
}
function imageURL(value,id) {
    if (typeof value !== 'string' || value.length>2048 || /[\s<>"'\x60\\]/.test(value)) return '';
    try {
        const url=new URL(value);
        const prefix='/v0/b/fpc-per.firebasestorage.app/o/';
        if (url.origin !== 'https://firebasestorage.googleapis.com' || url.username || url.password ||
            !url.pathname.startsWith(prefix)) return '';
        const path=decodeURIComponent(url.pathname.slice(prefix.length));
        const legacy = path === 'capa_'+id+'.jpg' ||
            (path.startsWith('galeria_'+id+'_') && /^galeria_\d+_\d+_\d+\.jpg$/.test(path));
        const current = path.startsWith('eventos/'+id+'/') && !path.includes('..');
        return legacy || current ? url.href : '';
    } catch (_) { return ''; }
}

function eventView(e,year) {
    const id=Number(e.id);
    if (!visible(e) || !Number.isSafeInteger(id) || id<=0 || !seasons.inYear(e,year,ROOT) ||
        !['OPEN','CLOSED','POSTPONED','CANCELLED'].includes(e.status) || !publicText(e.t)) return null;
    const out={id,year,status:e.status,t:publicText(e.t,160)};
    for(const key of ['d','m','type','city','val','closeDate','qDate','qTime','startListDate']) {
        if(e[key]!=null) out[key]=publicText(e[key]);
    }
    for(const key of ['hasQualify','pointsEnabled','startListPublished','open']) {
        if(typeof e[key]==='boolean') out[key]=e[key];
    }
    for(const key of ['points','qPoints']) {
        if(Array.isArray(e[key])) out[key]=e[key].slice(0,100).map(x=>/^\d{1,6}$/.test(String(x))?Number(x):'');
    }
    if(e.seals && typeof e.seals==='object') out.seals=Object.values(e.seals).slice(0,12).map(x=>publicText(x,25)).filter(Boolean);
    if(e.extraVals && typeof e.extraVals==='object') {
        out.extraVals=Object.fromEntries(Object.entries(e.extraVals).slice(0,80)
            .filter(([k,v])=>publicText(k)===k && /^[\p{L}\d +().-]{1,46}$/u.test(k) && /^\d{1,5}([.,]\d{1,2})?$/.test(String(v))));
    }
    out.img=imageURL(e.img,id);
    out.gallery=Object.values(e.gallery||{}).slice(0,25).map(img=>imageURL(img,id)).filter(Boolean);
    if(typeof e.mapsUrl==='string' && /^https:\/\/(?:maps\.app\.goo\.gl|(?:www\.|maps\.)?google\.com(?:\.br)?|goo\.gl)\//i.test(e.mapsUrl)) {
        out.mapsUrl=scalarText(e.mapsUrl,2048);
    }
    return out;
}

function resultsView(times,eventIds,cpf) {
    const aliases=new Map(), result=[];
    for (const t of rows(times)) {
        const evtId=Number(t.evtId);
        if(!eventIds.has(evtId) || !visible(t) || !['1st','2nd','oficial','qualify'].includes(t.runType||'1st')) continue;
        if (!['string','number'].includes(typeof t.cpf)) continue;
        const id=String(t.cpf).trim();
        if (!id || id.length>128) continue;
        const digits=id.replace(/[.\s-]/g,'');
        // As planilhas antigas também aceitam ID_SISTEMA. Não confundir um ID
        // alfanumérico com o CPF de um atleta que tenha os mesmos dígitos.
        const identity=/^\d{1,11}$/.test(digits) ? digits.padStart(11,'0') : 'id:'+id;
        // Identificador temporário apenas para agrupar as passagens desta resposta.
        if (!aliases.has(identity)) aliases.set(identity,'p'+(aliases.size+1));
        const entry={evtId, pilot:aliases.get(identity), own:identity===cpf, runType:t.runType||'1st'};
        for (const key of ['name','city','cat','val','num','status','penaltyStr']) {
            if (t[key]!=null) entry[key]=publicText(t[key],key==='num'?8:100);
        }
        if (t.generatedMilliseconds===true) entry.generatedMilliseconds=true;
        result.push(entry);
    }
    return result;
}

// Nunca recebe um caminho do cliente. Não carrega os demais inscritos nem a configuração privada.
async function readAthleteSeason(db,profile,cpf,year,call) {
    const read = async path => (await call('season_read',()=>db.ref(ROOT+'/'+path).get())).val();
    const [allYear,all,eventData,timeData]=await Promise.all([
        read('config/allowAllIDsYear'),read('config/allowAllIDs'),read('events'),read('tempos')
    ]);
    const cardReleased=Number(allYear)===year || Number(profile.cardReleasedYear)===year ||
        (year===2026 && (all===true || profile.idReleased===true));
    const events=rows(eventData).map(e=>eventView(e,year)).filter(Boolean);
    const published=new Set(rows(eventData).filter(e=>e.resultsPublished!==false && e.timesPublished!==false &&
        !['CANCELLED','POSTPONED'].includes(e.status) && visible(e) && seasons.inYear(e,year,ROOT)).map(e=>Number(e.id)));
    const ids=new Set(events.map(e=>e.id).filter(id=>published.has(id)));
    return {year,cardReleased,events,results:resultsView(timeData,ids,cpf)};
}
module.exports={readAthleteSeason};
