/* DREAM_RELEASE_UPDATES_BEGIN */
(function(root){
  'use strict';
  var client=root.DreamFixedReleaseClient;
  var PROJECTS=[{repository:'Adirm007/reader',label:'读者',id:'cfc0375e-3c5c-4ea1-8b7b-2093c7df0a11'},{repository:'Adirm007/Protelysion',label:'书海',id:'cfc0375e-3c5c-4ea1-8b7b-2093c7df0a12'}];
  var RECEIPT='dream_fixed_update_receipt_v1',MIGRATION_BACKUP='dream_reader_fixed_migration_backup_v1',LIGHT_BACKUP='dream_reader_light_backup_v1';
  var READER_RULES=['cfc0375e-3c5c-4ea1-8b7b-2093c7df0a11','b1c5a3f2-1007-4e0a-9d7e-5a1e0c0d1007','67cdbb11-48d4-4c04-80d3-8300d24935f7'];
  // Since expression sprites the official letter matcher has two groups (id, letter) and every replacement reads both.
  // Updaters used to keep the installed matcher, so a one-group official matcher handed the new replacement the match
  // position as the letter (a bare number). An official matcher, old or new, now follows the release; one the player
  // wrote stays. ReaderExprCatalog holds the official texts; builds without it keep the matcher as before.
  function exprCatalog(){return typeof ReaderExprCatalog!=='undefined'?ReaderExprCatalog:root.ReaderExprCatalog;}
  function letterFind(old,incoming){
    var E=exprCatalog();
    if(!E||typeof E.isOfficialFind!=='function'||!old||typeof incoming!=='string'||!incoming||incoming===old.find_regex||!E.isOfficialFind(old.find_regex))return {};
    return {find_regex:incoming};
  }
  // A reader rule an older updater left half-updated: the one-group official matcher with a replacement that reads a
  // second group.
  function halfUpdated(rule,E){return READER_RULES.indexOf(rule.id)>=0&&E.isLegacyFind(rule.find_regex)&&String(rule.replace_string||'').indexOf('$'+'2')>=0;}
  // Older builds saved every regex of every scope here and could fill the shared 5 MB browser storage.
  // Keep only the rules an update replaced; anything unreadable is dropped.
  function compactBackups(storage){
    function shrink(key,fn){try{var raw=storage.getItem(key);if(!raw||raw.length<100000)return;var next=fn(JSON.parse(raw));if(next)storage.setItem(key,JSON.stringify(next));else storage.removeItem(key);}catch(e){try{storage.removeItem(key);}catch(e2){}}}
    shrink(RECEIPT,function(r){if(!r||!Array.isArray(r.expected)||!Array.isArray(r.backup))return null;r.backup=r.backup.map(function(g){return {option:g.option,list:(g.list||[]).filter(function(rule){return r.expected.some(function(e){return e.id===rule.id&&JSON.stringify(e.scope)===JSON.stringify(g.option);});})};}).filter(function(g){return g.list.length;});return r;});
    shrink(MIGRATION_BACKUP,function(b){if(!b||!Array.isArray(b.regexes))return null;b.regexes=b.regexes.filter(function(rule){return READER_RULES.indexOf(rule.id)>=0;});return b;});
    shrink(LIGHT_BACKUP,function(b){if(!b||!Array.isArray(b.list))return null;b.list=b.list.filter(function(rule){return READER_RULES.indexOf(rule.id)>=0;});return b;});
  }
  // A backup never blocks an update: the replaced rules are small and remain downloadable from the immutable release.
  function storeBackup(win,key,value){
    var text=JSON.stringify(value),storage;
    try{storage=win.localStorage;storage.setItem(key,text);return true;}catch(e){}
    try{compactBackups(storage);storage.setItem(key,text);return true;}catch(e){}
    try{storage.removeItem(key);}catch(e){}
    return false;
  }
  function host(){
    var candidates=[];try{candidates.push(root.top);}catch(e){}try{candidates.push(root.parent);}catch(e){}candidates.push(root);
    for(var i=0;i<candidates.length;i++)try{var w=candidates[i],h=w&&w.TavernHelper;if(h&&typeof h.getTavernRegexes==='function')return {window:w,helper:h};}catch(e){}
    throw Error('未找到可读取正则的酒馆助手；可从发布页手动导入固定版');
  }
  function helperReady(h){
    if(typeof h.replaceTavernRegexes!=='function'||typeof h.getTavernHelperVersion!=='function')return false;
    var m=String(h.getTavernHelperVersion()).match(/^v?(\d+)\.(\d+)\.(\d+)/);
    return !!m&&client.compare(m.slice(1).join('.'),'4.9.3')>=0;
  }
  function contextKey(w){
    if(root.DreamRegexUpdateGuard)return JSON.stringify(root.DreamRegexUpdateGuard.identity(w));
    try{var c=w.SillyTavern.getContext();return JSON.stringify([c.characterId,c.chatId,c.name2]);}catch(e){return 'unknown';}
  }
  function scan(){
    if(!client)throw Error('固定版更新校验模块不可用');
    var h=host(), scopes=[{type:'global'},{type:'character',name:'current'},{type:'preset',name:'in_use'}], lists=[],errors=[];
    var projects=PROJECTS.map(function(p){return Object.assign({},p,{installed:[],invalid:[]});});
    scopes.forEach(function(option){
      try{
        var list=h.helper.getTavernRegexes(Object.assign({},option));if(!Array.isArray(list))throw Error('正则列表格式异常');
        var record={option:option,list:list};lists.push(record);
        list.forEach(function(regex,index){
          projects.forEach(function(p){
            var text=String(regex.replace_string||'');
            if(regex.id!==p.id&&text.indexOf('"repository":"'+p.repository+'"')<0)return;
            try{var m=client.fromInstalled(regex,p.repository);p.installed.push({metadata:m,regex:regex,index:index,scope:option});}
            catch(e){if(regex.id===p.id||text.indexOf('<!-- FIXED_RELEASE:')>=0)p.invalid.push(String(e.message||e));}
          });
        });
      }catch(e){errors.push(option.type+'：'+String(e.message||e));}
    });
    return {host:h,lists:lists,projects:projects,errors:errors,context:contextKey(h.window),fingerprint:JSON.stringify(lists)};
  }
  async function check(options){
    // Backup housekeeping belongs to an explicit update check, never to normal runtime startup.
    try{compactBackups(host().window.localStorage);}catch(e){}
    var snapshot=scan();
    var projects=snapshot.projects.filter(function(p){return !options||!options.repositories||options.repositories.indexOf(p.repository)>=0;});
    var results=await Promise.allSettled(projects.map(function(p){return client.latest(p.repository);}));
    return {snapshot:snapshot,projects:projects.map(function(p,i){
      var r=results[i],state=Object.assign({},p,{latest:r.status==='fulfilled'?r.value:null,error:r.status==='rejected'?String(r.reason&&r.reason.message||r.reason):null});
      state.updatable=!state.error&&state.latest&&state.installed.length===1&&!state.invalid.length&&client.compare(state.latest.version,state.installed[0].metadata.version)>0;
      return state;
    })};
  }
  async function apply(checked,letters,assertCurrent){
    if(assertCurrent)assertCurrent();
    letters=letters||[];
    if(!Array.isArray(letters)||letters.length>1)throw Error('轻量信件更新列表无效');
    letters.forEach(function(letter){if(!letter||letter.repository!=='Adirm007/reader'||letter.id!=='b1c5a3f2-1007-4e0a-9d7e-5a1e0c0d1007'||letter.scriptName!=='读者对话渲染-脚本版'||typeof letter.replaceString!=='string'||letter.replaceString.length>200000||letter.replaceString.indexOf('ReaderLetter')<0||/<audio\b|function\s+openDreamLobby\b/i.test(letter.replaceString))throw Error('合并更新必须使用已校验的读者轻量信件');});
    var before=checked.snapshot, helper=before.host.helper;
    if(!helperReady(helper))throw Error('一键更新需要酒馆助手 4.9.3 或更新版本；请升级助手或从发布页手动导入');
    if(before.errors.length)throw Error('部分正则范围无法读取，不能安全更新：'+before.errors.join('；'));
    var changes=checked.projects.filter(function(p){return p.updatable;});
    if(!changes.length&&!letters.length)throw Error('没有可执行的一键更新');
    var guard=root.DreamRegexUpdateGuard;
    if(!guard)throw Error('正则设置保护模块不可用，请手动导入固定版');
    var affected=before.lists.filter(function(g){return changes.some(function(p){return JSON.stringify(p.installed[0].scope)===JSON.stringify(g.option);})||letters.some(function(letter){return JSON.stringify(letter.scope)===JSON.stringify(g.option);});});
    var rawBefore=affected.map(function(g){return guard.assertSafe(before.host.window,g.option,g.list).rawFingerprint;});
    // No host mutation occurs until every selected artifact has been downloaded and verified.
    var downloads=await Promise.all(changes.map(function(p){return client.download(p.latest);}));
    if(assertCurrent)assertCurrent();
    var now=scan();
    if(now.context!==before.context||now.fingerprint!==before.fingerprint)throw Error('角色、预设或正则在检查后发生变化，请重新检查更新');
    var expected=[], groups=now.lists.map(function(scope){return {option:scope.option,list:scope.list,changed:false};});
    for(var i=0;i<changes.length;i++){
      var installed=changes[i].installed[0], incoming=downloads[i].regex;
      var group=groups.find(function(g){return JSON.stringify(g.option)===JSON.stringify(installed.scope);});
      var old=group.list[installed.index];
      if(!old||old.id!==installed.regex.id)throw Error('目标正则发生变化，请重新检查');
      // Keep the user's enabled state, depth, placement, position and own matcher. Upgrade the loader, and with it
      // an official reader letter matcher (see letterFind).
      group.list[installed.index]=Object.assign({},old,{script_name:String(incoming.scriptName||old.script_name),replace_string:incoming.replaceString},changes[i].repository==='Adirm007/reader'?letterFind(old,incoming.findRegex):{});group.changed=true;
      expected.push({repository:changes[i].repository,version:downloads[i].metadata.version,id:old.id,scope:group.option,replaceSha256:await client.sha256(new TextEncoder().encode(incoming.replaceString))});
    }
    for(var j=0;j<letters.length;j++){
      var letter=letters[j],letterGroup=groups.find(function(g){return JSON.stringify(g.option)===JSON.stringify(letter.scope);});
      var previous=letterGroup&&letterGroup.list[letter.index];
      if(!previous||previous.id!==letter.id)throw Error('轻量信件发生变化，请重新检查');
      letterGroup.list[letter.index]=Object.assign({},previous,{script_name:letter.scriptName,replace_string:letter.replaceString},letterFind(previous,letter.findRegex));letterGroup.changed=true;
      expected.push({repository:letter.repository,version:letter.version,id:letter.id,scope:letter.scope,replaceSha256:await client.sha256(new TextEncoder().encode(letter.replaceString))});
    }
    if(assertCurrent)assertCurrent();
    var finalSnapshot=scan();
    if(finalSnapshot.context!==before.context||finalSnapshot.fingerprint!==before.fingerprint)throw Error('正则设置在下载时发生变化，请重新检查');
    affected.forEach(function(g,index){
      var fresh=finalSnapshot.lists.find(function(s){return JSON.stringify(s.option)===JSON.stringify(g.option);});
      if(guard.assertSafe(before.host.window,g.option,fresh.list).rawFingerprint!==rawBefore[index])throw Error('正则原始设置已变化，请重新检查');
    });
    var replaced=before.lists.map(function(g){return {option:g.option,list:g.list.filter(function(rule){return expected.some(function(e){return e.id===rule.id&&JSON.stringify(e.scope)===JSON.stringify(g.option);});})};}).filter(function(g){return g.list.length;});
    var receipt={schema:1,phase:'submitted',startedAt:Date.now(),context:before.context,expected:expected,backup:replaced};
    receipt.stored=storeBackup(before.host.window,RECEIPT,receipt);
    if(assertCurrent)assertCurrent();
    var jobs=[];
    groups.filter(function(g){return g.changed;}).forEach(function(g){
      // Start every host call in the same synchronous turn: refreshing reader may destroy this iframe.
      try{jobs.push(Promise.resolve(helper.replaceTavernRegexes(g.list,Object.assign({},g.option))));}catch(e){jobs.push(Promise.reject(e));}
    });
    var outcomes=await Promise.allSettled(jobs);
    var failed=outcomes.filter(function(r){return r.status==='rejected';});
    if(failed.length){receipt.phase='partial';receipt.errors=failed.map(function(r){return String(r.reason&&r.reason.message||r.reason);});receipt.stored=storeBackup(before.host.window,RECEIPT,receipt);throw Error('部分正则提交失败，'+(receipt.stored?'备份已保留':'浏览器存储空间不足，旧正则备份未保存（可从发布页重新下载旧版）')+'；请重新检查实际版本：'+receipt.errors.join('；'));}
    return receipt;
  }
  async function receiptStatus(){
    var current=scan(),raw=current.host.window.localStorage.getItem(RECEIPT);if(!raw)return null;
    var receipt=JSON.parse(raw);if(receipt.schema!==1||!Array.isArray(receipt.expected))throw Error('更新记录无法读取');
    var verified=[];
    for(var i=0;i<receipt.expected.length;i++){
      var e=receipt.expected[i],scope=current.lists.find(function(g){return JSON.stringify(g.option)===JSON.stringify(e.scope);});
      var found=scope&&scope.list.filter(function(r){return r.id===e.id;});
      var matches=!!found&&found.length===1&&await client.sha256(new TextEncoder().encode(found[0].replace_string))===e.replaceSha256;
      verified.push({repository:e.repository,version:e.version,matches:matches});
    }
    return {receipt:receipt,verified:verified,contextMatches:current.context===receipt.context};
  }
  function exportBackup(){
    var h=host(),raw=h.window.localStorage.getItem(RECEIPT);if(!raw)throw Error('没有可导出的更新备份');
    var doc=h.window.document,url=URL.createObjectURL(new Blob([raw],{type:'application/json'})),a=doc.createElement('a');
    a.href=url;a.download='reader-booksea-regex-update-backup.json';doc.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},5000);
  }
  async function downloadRegex(project){
    var file=await client.download(project.latest),doc=host().window.document,url=URL.createObjectURL(new Blob([file.bytes],{type:'application/json'})),a=doc.createElement('a');
    a.href=url;a.download=(project.repository==='Adirm007/reader'?'reader':'protelysion')+'-fixed.regex.json';doc.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},5000);
  }
  // The player already accepted the update that left a reader rule half-updated (halfUpdated); its letters showed a
  // number instead of their text. The controller finishes that update on start: once per page and context, only that
  // rule's matcher, only when the helper can keep every other setting of the scope. Writing reloads the chat once.
  async function repairLetterRules(){
    var E=exprCatalog();
    if(!E||typeof E.isLegacyFind!=='function'||typeof E.findRegex!=='string'||!root.DreamRegexUpdateGuard)return 0;
    var snapshot=scan(),w=snapshot.host.window,helper=snapshot.host.helper,seen=w.__readerLetterMatcherRepair||(w.__readerLetterMatcherRepair={});
    if(seen[snapshot.context])return 0;
    seen[snapshot.context]=true;
    if(!helperReady(helper))return 0;
    var groups=[];
    snapshot.lists.forEach(function(g){
      if(!g.list.some(function(rule){return halfUpdated(rule,E);}))return;
      try{root.DreamRegexUpdateGuard.assertSafe(w,g.option,g.list);}catch(e){return;}
      groups.push({option:g.option,list:g.list.map(function(rule){return halfUpdated(rule,E)?Object.assign({},rule,{find_regex:E.findRegex}):rule;})});
    });
    if(!groups.length||root.__readerControllerAlive===false)return 0;
    // Start every host call in the same turn, as apply() does: reloading the chat may end this controller.
    var jobs=groups.map(function(g){try{return Promise.resolve(helper.replaceTavernRegexes(g.list,Object.assign({},g.option)));}catch(e){return Promise.reject(e);}});
    await Promise.all(jobs);
    return groups.length;
  }
  root.DreamReleaseUpdates=Object.freeze({scan:scan,check:check,apply:apply,receiptStatus:receiptStatus,exportBackup:exportBackup,storeBackup:storeBackup,letterFind:letterFind,repairLetterRules:repairLetterRules});
  root.openDreamReleaseUpdates=function(e,toastFn){
    if(e&&e.stopPropagation)e.stopPropagation();
    var doc=getCustomPersonaHostDocument(),shell=createCustomPersonaLibraryShell(doc,'检查更新','');
    dreamAddonCss(doc);
    var box=doc.createElement('div');box.className='dad-form';var status=doc.createElement('div');status.className='dad-status';status.setAttribute('aria-live','polite');
    var info=doc.createElement('div');info.style.whiteSpace='pre-wrap';info.style.lineHeight='1.8';var buttons=doc.createElement('div');buttons.className='dad-row';box.appendChild(info);box.appendChild(status);box.appendChild(buttons);shell.card.appendChild(box);
    var busy=false;
    function setStatus(text,error){status.textContent=text;status.className='dad-status'+(error?' err':'');}
    function addButton(label,fn,primary){var b=customPersonaButton(doc,label,primary?'cpl-btn-primary':'',fn);buttons.appendChild(b);return b;}
    PROJECTS.forEach(function(p){var link=doc.createElement('a');link.href='https://github.com/'+p.repository+'/releases';link.target='_blank';link.rel='noopener noreferrer';link.textContent=p.label+'发布页';link.style.marginRight='16px';box.appendChild(link);});
    async function run(){
      if(busy)return;busy=true;buttons.textContent='';info.textContent='';setStatus('正在检查…');
      try{
        var checked=await check(), lines=[];
        checked.projects.forEach(function(p){
          var current=p.installed.length===1?'v'+p.installed[0].metadata.version+(p.installed[0].regex.enabled?'':'（已停用）'):p.installed.length>1?'发现重复安装':'未安装固定版';
          var detail=p.error?'检查失败：'+p.error:!p.latest?'仓库尚无不可变正式固定版':p.updatable?'可用更新 v'+p.latest.version:p.installed.length===1?'没有可用更新（仓库 v'+p.latest.version+'）':'仓库固定版 v'+p.latest.version+'，请先手动导入';
          if(p.invalid.length)detail='固定版设置无效：'+p.invalid.join('；');
          if(p.installed.length>1)detail='请先处理重复正则，再检查更新';
          lines.push(p.label+'：当前 '+current+'\n'+detail);
        });
        info.textContent=lines.join('\n\n');
        var candidates=checked.projects.filter(function(p){return p.updatable;});
        if(checked.snapshot.errors.length)setStatus('读取正则失败：'+checked.snapshot.errors.join('；'),true);
        else if(checked.projects.some(function(p){return p.error;}))setStatus('部分仓库检查失败，无法确认的项目不会更新。',true);
        else setStatus(candidates.length?'发现 '+candidates.length+' 项更新。更新会重新加载界面，原正则会先备份。':'检查完成。');
        if(candidates.length&&!checked.snapshot.errors.length){
          if(!helperReady(checked.snapshot.host.helper))setStatus('当前助手不支持安全替换，请升级至 4.9.3 或更新版本，或从发布页手动导入。',true);
          else addButton('一键更新（'+candidates.length+' 项）',async function(){
            if(busy)return;busy=true;buttons.textContent='';setStatus('正在下载并校验更新；校验完成后替换正则……');
            try{var done=await apply(checked);setStatus('更新已提交，酒馆正在保存并重新加载界面。请重新打开此页核对结果。'+(done.stored?'':'浏览器存储空间不足，旧正则备份未保存，可从发布页重新下载旧版。'));}
            catch(err){setStatus(String(err&&err.message||err),true);addButton('重新检查',run);}
            finally{busy=false;}
          },true);
        }
        checked.projects.filter(function(p){return p.latest&&!p.error;}).forEach(function(p){addButton('下载'+p.label+'固定版',async function(){try{setStatus('正在校验下载……');await downloadRegex(p);setStatus('已下载经过校验的固定版；请在正则设置中导入。');}catch(e){setStatus(String(e.message||e),true);}});});
        var receipt=await receiptStatus();
        if(receipt&&receipt.contextMatches){var result=doc.createElement('div');result.className='dad-hint';result.textContent='上次更新核对：'+receipt.verified.map(function(v){var name=v.repository==='Adirm007/reader'?'读者':'书海';return name+' v'+v.version+(v.matches?' 已加载':' 尚未匹配，请重试或手动恢复');}).join('；');box.appendChild(result);addButton('导出更新备份',exportBackup);}
      }catch(err){setStatus(String(err&&err.message||err),true);}
      finally{busy=false;addButton('重新检查',run);addButton('关闭',function(){shell.close();});}
    }
    run();
  };
})(window);
/* DREAM_RELEASE_UPDATES_END */
