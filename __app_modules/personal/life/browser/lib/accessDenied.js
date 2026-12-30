// A temporary network failure can leave a reading visible. A revoked session cannot.
export const accessDenied = error => error?.status === 401 || error?.status === 403;
