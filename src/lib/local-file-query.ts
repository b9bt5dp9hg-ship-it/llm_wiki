function fold(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss")
}

// Scanner filenames often encode a slash as a dash or underscore. A typed
// reference should never match fragments of longer numbers or span two fields.
export function localFileQuery(query: string) {
  const numbers: RegExp[] = []
  const words: string[] = []
  for (const token of fold(query).split(/\s+/).filter(Boolean)) {
    const pair = /^(\d{1,16})[\/_-](\d{2,4})$/.exec(token)
    const issue = /^#(\d{1,16})$/.exec(token)
    // Only the bounded digits from the captures enter these patterns.
    if (pair) numbers.push(new RegExp("(?:^|\\D)" + pair[1] + "[\\s/_–—-]+" + pair[2] + "(?!\\d)"))
    else if (issue) numbers.push(new RegExp("(?:^|\\D)" + issue[1] + "(?!\\d)"))
    else words.push(token)
  }
  return (...fields: string[]) => {
    const normalized = fields.map(fold)
    return numbers.every(pattern => normalized.some(field => pattern.test(field)))
      && words.every(word => normalized.some(field => field.includes(word)))
  }
}
