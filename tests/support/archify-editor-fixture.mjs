import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const bundled = await build({entryPoints:['src/infrastructure/vscode/windows/archify-editor.ts'], bundle:true,
  write:false, platform:'node', format:'cjs', target:'node18', external:['vscode'], define:{__AF_RELEASE__:'false'}});

export function fixture(renderer, options = {}) {
  const messages=[], commands=[], registrations=[], saves=new Set(), themes=new Set(), dialogs=[], writes=[], htmls=[];
  let received, disposed;
  const uri = path => ({fsPath:path, toString:()=> 'file://'+path});
  // A workspace Memento shared by every panel of this fixture, so reopening a diagram can be checked.
  const memento=options.memento ?? new Map();
  const states={get:key=>memento.get(key),update:async(key,value)=>{memento.set(key,structuredClone(value));}};
  // The Problems panel: the latest diagnostics per document URI, as the editor last reported them.
  const problems=new Map();
  const diagnostics={set:(target,list)=>problems.set(target.toString(),list),delete:target=>problems.delete(target.toString()),dispose(){}};
  class Range{constructor(line,character,endLine,endCharacter){this.start={line,character};this.end={line:endLine,character:endCharacter};}}
  class Diagnostic{constructor(range,message,severity){this.range=range;this.message=message;this.severity=severity;}}
  const vscode={
    Range, Diagnostic, DiagnosticSeverity:{Error:0}, languages:{createDiagnosticCollection:()=>diagnostics},
    Uri:{joinPath:(root,...parts)=>uri(join(root.fsPath,...parts)),file:uri}, env:{language:'ko'},
    ViewColumn:{Beside:2}, ExtensionMode:{Development:2}, ColorThemeKind:{Light:1,Dark:2,HighContrast:3,HighContrastLight:4},
    window:{registerCustomEditorProvider:(...args)=>{registrations.push(args);return{dispose(){}};}, activeColorTheme:{kind:options.themeKind ?? 1},
      onDidChangeActiveColorTheme:fn=>{themes.add(fn);return{dispose:()=>themes.delete(fn)};},
      showSaveDialog:async value=>{dialogs.push(value);return options.saveTarget===undefined?value.defaultUri:options.saveTarget;},
      showErrorMessage:async()=>undefined},
    workspace:{isTrusted:true,getConfiguration:()=>({get:()=>undefined}),onDidSaveTextDocument:fn=>{saves.add(fn);return{dispose:()=>saves.delete(fn)};},
      fs:{writeFile:async(target,data)=>{writes.push([target,data]);}}},
    commands:{executeCommand:async(...args)=>commands.push(args)}
  };
  const module={exports:{}};
  runInNewContext(bundled.outputFiles[0].text,{module,exports:module.exports,console,process,Buffer,AbortController,
    require:name=>name==='vscode'?vscode:require(name)});
  let html='';
  const panel={webview:{cspSource:options.cspSource ?? 'https://resources.test',options:{},
    get html(){return html;}, set html(value){html=value;htmls.push(value);options.onHtml?.(value);},
    asWebviewUri:value=>({toString:()=> options.resource ? options.resource(value) : 'https://resources.test'+value.fsPath}),
    onDidReceiveMessage:fn=>{received=fn;return{dispose(){received=undefined;}};},
    async postMessage(message){messages.push(message);await options.postMessage?.(message);return true;}},
    onDidDispose:fn=>{disposed=fn;return{dispose(){}};}};
  const provider=new module.exports.ArchifyEditor(uri(resolve('.')),renderer,options.states===false?undefined:states,diagnostics);
  return {provider,panel,messages,commands,registrations,vscode,uri,exports:module.exports,memento,dialogs,writes,htmls,problems,
    theme:()=>{for(const fn of themes)fn();},
    send:data=>received(data),save:document=>{for(const fn of saves)fn(document);},
    dispose:()=>disposed(), listenerCount:()=>saves.size+themes.size};
}

export async function waitFor(fn) {
  // About 4 s alone; the full parallel test run (tests/run.py) multiplies that, so allow a wider bound.
  const end=Date.now()+60_000;
  while(!fn()) { if(Date.now()>end)throw new Error('Editor update timed out');await new Promise(resolve=>setImmediate(resolve)); }
}
