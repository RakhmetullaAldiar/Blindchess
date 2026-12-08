// Запросы к REST API. JWT хранится в localStorage («Запомнить меня»)
// или в sessionStorage (только до закрытия вкладки) и отправляется в заголовке Authorization.
const KEY = 'blindchess-token';
let token = '';
let unauthorizedHandler = null;

try { token = sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; } catch { /* хранилище недоступно */ }

export const getToken = () => token;

export function setToken(value, remember = true) {
  token = value;
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
    (remember ? localStorage : sessionStorage).setItem(KEY, value);
  } catch { /* без хранилища токен живёт до перезагрузки страницы */ }
}

export function clearToken() {
  token = '';
  try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch { /* ничего */ }
}

export function onUnauthorized(handler) { unauthorizedHandler = handler; }

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  const sentToken = token;
  if (sentToken) headers.Authorization = 'Bearer ' + sentToken;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    // Адрес относительный: так приложение работает и с сервера, и из подпапки.
    response = await fetch(path.startsWith('/') ? path.slice(1) : path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте, что он запущен.', 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // 401 на запрос с токеном означает, что сеанс истёк.
    if (response.status === 401 && sentToken && sentToken === token) unauthorizedHandler?.(data.error);
    throw new ApiError(data.error || 'Не удалось выполнить запрос.', response.status);
  }
  return data;
}
