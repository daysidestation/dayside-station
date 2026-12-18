export function guidedLessonClient({ learnerId, courseId, grant }) {
  const base = '/api/v1/school/guided-lesson/' + [learnerId, courseId].map(encodeURIComponent).join('/');
  async function request(path, body, signal) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-School-Guided-Grant': grant, 'Content-Type': 'application/json' },
      signal,
      body: body && JSON.stringify(body),
      cache: 'no-store',
    });
    if (!response.ok) throw Object.assign(new Error('Lesson unavailable'), { status: response.status });
    return response.json();
  }
  return {
    open: (signal) => request('/open', {}, signal),
    read: (signal) => request('', undefined, signal),
    dispatch: (event, signal) => request('/actions', event, signal),
  };
}
