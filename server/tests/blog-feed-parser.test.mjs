import test from 'node:test';
import assert from 'node:assert/strict';
import {blogFeedItems,blogFeedField,blogFeedLink} from '../blog-feed-parser.js';

test('bounded RSS and Atom extraction preserves supported item content and stops after 30 entries',()=>{
  const xml='<rss>'+Array.from({length:100},(_,i)=>'<item><title>Story '+i+'</title></item>').join('')+'</rss>';
  const items=blogFeedItems(xml);assert.equal(items.length,30);assert.equal(blogFeedField(items.at(-1),'title'),'Story 29');
  assert.deepEqual(blogFeedItems('<feed><ENTRY id="1"><title>Atom story</title></ENTRY></feed>'),['<title>Atom story</title>']);
  assert.equal(blogFeedItems('<item-extra>ignored</item-extra>').length,0);
});

test('malformed feeds with repeated unclosed tags do not retry full-body matches for every opening',()=>{
  assert.deepEqual(blogFeedItems('<item>'.repeat(100000)),[]);
  assert.equal(blogFeedField('<title>'.repeat(100000),'title'),'');
  assert.equal(blogFeedField('<description '.repeat(100000),'description'),'');
  assert.equal(blogFeedLink('<link '.repeat(100000)),'');
});

test('field text and CDATA are cleaned, namespaces work and only known field names are accepted',()=>{
  assert.equal(blogFeedField('<media:title><![CDATA[<b>Useful</b> &amp; safe]]></media:title>','title'),'Useful & safe');
  assert.equal(blogFeedField('<description>News</description>','description'),'News');
  assert.equal(blogFeedField('<title>News</title>','.*'),'');
  assert.equal(blogFeedField('<title>Unclosed','title'),'');
});

test('links support RSS text and Atom href without scanning unrelated attributes',()=>{
  assert.equal(blogFeedLink('<link>https://publisher.example/story</link>'),'https://publisher.example/story');
  assert.equal(blogFeedLink('<link rel="alternate" href="https://publisher.example/story"/>'),'https://publisher.example/story');
  assert.equal(blogFeedLink('<link-extra href="https://publisher.example/ignored"/>'),'');
});
