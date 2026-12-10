export function downloadTerms(name, text, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const termsText = terms => `${terms.title}\nRole: ${terms.role}\nVersion: ${terms.version}\nSHA-256: ${terms.sha256}\n\n${terms.content}`;
