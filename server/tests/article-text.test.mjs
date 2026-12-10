import test from 'node:test';import assert from 'node:assert/strict';
import { articleText } from '../../src/lib/articleText.js';
test('strips encoded and nested RSS markup without exposing attributes',()=>{
 assert.equal(articleText('&lt;a href=&quot;https://example.com&quot;&gt;Payments &amp;amp; Solana&lt;/a&gt;&amp;nbsp;&lt;font color=&quot;red&quot;&gt;Publisher&lt;/font&gt;'),'Payments & Solana Publisher');
 assert.equal(articleText('&amp;lt;b&amp;gt;News&amp;lt;/b&amp;gt;'),'News');
});
test('handles numeric entities, CDATA, unsafe content and truncated tags',()=>{
 assert.equal(articleText('<![CDATA[<p>It&#8217;s &#x1f680; &mdash; live</p>]]>'),'It’s 🚀 — live');
 assert.equal(articleText('<script>alert(1)</script><style>p{}</style><p>Safe news</p>'),'Safe news');
 assert.equal(articleText('<a href="https://example.com/really-long'),'');
 assert.equal(articleText('Fees < 2% & growth > 5%'),'Fees < 2% & growth > 5%');
});
