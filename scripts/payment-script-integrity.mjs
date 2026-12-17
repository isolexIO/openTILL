import {createHash} from 'node:crypto';

// Pin local executable entry scripts and module preloads to this exact build.
// Dynamic chunks and provider-managed SDKs require separate monitoring.
export function paymentScriptIntegrity() {
  return {
    name:'opentill-script-integrity', apply:'build', enforce:'post',
    generateBundle:{order:'post',handler(_options,bundle) {
      const html=bundle['index.html'];
      if (!html || html.type!=='asset') throw Error('Missing application document');
      let count=0;
      html.source=String(html.source).replace(/<(?:script|link)\b[^>]*>/gi,tag=>{
        if (!/^<script\b/i.test(tag) && !/\brel="modulepreload"/i.test(tag)) return tag;
        const path=tag.match(/\b(?:src|href)="\/(assets\/[^"]+\.js)"/i)?.[1];
        if (!path || !bundle[path] || bundle[path].type!=='chunk') throw Error('Unreviewed script in application document');
        const digest=createHash('sha384').update(bundle[path].code,'utf8').digest('base64');
        count++;
        return tag.replace(/^<(\w+)/,'<$1 integrity="sha384-'+digest+'"');
      });
      if (!count) throw Error('Missing executable entry script');
    }},
  };
}
