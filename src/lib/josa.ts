/** 마지막 글자에 받침이 있는지 (한글이 아니면 받침 없음으로 처리) */
export function hasBatchim(word: string): boolean {
  const ch = word.trim().slice(-1);
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

type JosaPair = '이/가' | '은/는' | '을/를' | '와/과' | '아/야' | '이랑/랑';

/** 이름 뒤에 알맞은 조사 붙이기 — josa('콩이', '이/가') → '콩이가', josa('치즈냥', '이/가') → '치즈냥이' */
export function josa(word: string, pair: JosaPair): string {
  const [withBatchim, withoutBatchim] = pair.split('/');
  return word + (hasBatchim(word) ? withBatchim : withoutBatchim);
}
