'use strict';

const { DOMParser } = require('@xmldom/xmldom');
const { fetchSourceDocument, isBlockedHost, normalizeSourceUrl } = require('../content-extractor');
const { MAX_FEED_BYTES, MAX_FEED_ITEMS } = require('../../../constants/discovery-constants');
const { DiscoveryProviderError } = require('./provider-utils');

const XML_TYPES = ['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml'];

function nodeText(parent, names) {
  for (const name of names) {
    const children = parent.getElementsByTagName(name);
    if (children.length > 0 && children[0].textContent) return children[0].textContent.trim();
  }
  return '';
}

function itemLink(item) {
  const links = item.getElementsByTagName('link');
  for (let index = 0; index < links.length; index += 1) {
    const href = links[index].getAttribute('href');
    const rel = links[index].getAttribute('rel');
    const textLink = links[index].textContent?.trim();
    if (href && (!rel || rel === 'alternate')) return href;
    if (textLink) return textLink;
  }
  return '';
}

function parseFeed(xml, feedUrl) {
  if (typeof xml !== 'string' || xml.length === 0 || Buffer.byteLength(xml, 'utf8') > MAX_FEED_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new DiscoveryProviderError('rss', 'RSS_XML_INVALID');
  }
  const errors = [];
  const document = new DOMParser({
    errorHandler: {
      warning: () => {},
      error: (message) => errors.push(message),
      fatalError: (message) => errors.push(message),
    },
    resolveExternals: false,
    entityExpansionLimit: 0,
  }).parseFromString(xml, 'application/xml');
  if (errors.length > 0 || !document?.documentElement) throw new DiscoveryProviderError('rss', 'RSS_XML_INVALID');
  const nodes = [...Array.from(document.getElementsByTagName('item')), ...Array.from(document.getElementsByTagName('entry'))].slice(0, MAX_FEED_ITEMS);
  return nodes.flatMap((item) => {
    const title = nodeText(item, ['title']);
    const description = nodeText(item, ['description', 'content:encoded', 'content']);
    const rawLink = itemLink(item);
    let link = '';
    if (rawLink) {
      try {
        const parsedLink = new URL(rawLink, feedUrl);
        if (parsedLink.protocol !== 'https:' || parsedLink.username || parsedLink.password || isBlockedHost(parsedLink.hostname)) return [];
        link = normalizeSourceUrl(parsedLink.toString());
      } catch { return []; }
    }
    if (!title || !description || !link) return [];
    return [{
      id: nodeText(item, ['guid', 'id']) || link,
      title: title.slice(0, 500),
      description: description.slice(0, 100000),
      link,
      company: nodeText(item, ['company', 'employer']),
      location: nodeText(item, ['location']),
      applicationUrl: nodeText(item, ['applyUrl', 'applicationUrl']),
      publishedAt: nodeText(item, ['pubDate', 'published', 'updated']),
      employmentType: nodeText(item, ['employmentType']),
      salary: nodeText(item, ['salary']),
    }];
  });
}

function createRssProvider({ fetchDocument = fetchSourceDocument } = {}) {
  return {
    type: 'rss',
    async fetchJobs(source) {
      const feedUrl = source?.source_config?.feed_url;
      if (typeof feedUrl !== 'string') throw new DiscoveryProviderError('rss', 'SOURCE_CONFIG_INVALID');
      let document;
      try {
        document = await fetchDocument(feedUrl, { acceptedContentTypes: XML_TYPES, maxBytes: MAX_FEED_BYTES });
      } catch (error) {
        throw new DiscoveryProviderError('rss', error?.code || 'RSS_FEED_FETCH_FAILED', ['SOURCE_TIMEOUT', 'SOURCE_FETCH_FAILED', 'SOURCE_DNS_FAILED'].includes(error?.code));
      }
      return { jobs: parseFeed(document.text, document.finalUrl), apiRequests: 1 };
    },
  };
}

module.exports = { createRssProvider, parseFeed };
