/** WebP derivatives are the only downloaded files that need the native decoder. */
function imageUsesWebp(source) {
  return typeof source === 'string' && /^https:\/\/[^/?#]+\/api\/public\/media\/[1-9][0-9]{0,18}\/(?:thumbnail|catalog-thumbnail|display-thumbnail)$/.test(source);
}

module.exports = { imageUsesWebp };
