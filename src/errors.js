// Ошибка с HTTP-статусом и понятным пользователю текстом.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}
