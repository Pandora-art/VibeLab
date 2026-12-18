/**
 * Выбирает идентификатор модели из каталога TokenRouter.
 * Точное совпадение сохраняется; если введённое значение отсутствует в каталоге,
 * ищется модель, в id или имени которой встречается значимый фрагмент ввода
 * (например, «DeepSeek»), иначе берётся первая доступная модель.
 */
export function chooseCatalogModel(models, current) {
  const list = Array.isArray(models) ? models.filter((item) => item && typeof item.id === "string" && item.id.trim()) : [];
  if (list.length === 0) return null;
  const wanted = String(current ?? "").trim();
  if (wanted) {
    const exact = list.find((item) => item.id === wanted);
    if (exact) return exact.id;
  }
  const tokens = wanted
    .toLowerCase()
    .split(/[^a-z0-9а-яё]+/i)
    .filter((token) => token.length >= 3);
  if (tokens.length > 0) {
    const matched = list.find((item) => {
      const haystack = `${item.id} ${item.name || ""}`.toLowerCase();
      return tokens.some((token) => haystack.includes(token));
    });
    if (matched) return matched.id;
  }
  return list[0].id;
}
