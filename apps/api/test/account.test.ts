import { errorCode, TestApi, type Answer, type Body, type Visitor } from './support/api';

/** A patient's own account. A guest can call too, but only calls made while logged in are kept for the patient. */

const PHONE = '01112345678';
const PASSWORD = 'كلمة سر طويلة';
const line = (speaker: string, text: string) => ({
  speaker, text, at: '2026-12-28T12:00:05+02:00', hearingMs: null, thinkingMs: 700, speakingMs: null,
});
const transcript = [line('assistant', 'أهلا بيك'), line('caller', 'الكشف بكام')];

let api: TestApi;
let visitor: Visitor;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  api.clock.set('2026-12-28T12:00:00+02:00');
  visitor = await api.visitor();
});

/** One browser, which keeps the cookie of the patient. */
class Browser {
  cookie = '';
  constructor(readonly of: Visitor) {}

  async send(method: string, path = '', body?: unknown): Promise<Answer> {
    const answer = await api.request(method, `/v1/account${path}`, {
      body,
      headers: { Cookie: `${this.of.cookie}; ${this.cookie}` },
    });
    this.cookie = answer.headers.get('set-cookie')?.split(';')[0] ?? this.cookie;
    return answer;
  }
  register(phone = PHONE, name = 'منى أحمد'): Promise<Answer> {
    return this.send('POST', '', { name, phone, password: PASSWORD });
  }
  logIn(password = PASSWORD, phone = PHONE): Promise<Answer> {
    return this.send('POST', '/login', { phone, password });
  }
  async id(): Promise<string> {
    return (await this.send('GET')).body.account.id as string;
  }
  async calls(): Promise<Body[]> {
    return (await this.send('GET', '/calls')).body.calls as Body[];
  }
}

const talk = async (accountId?: string) => {
  const call = await visitor.startCall(accountId);
  await call.end('completed', { summary: 'ملخص للعيادة', transcript });
  return call.id;
};

it('is a guest first, then registers, logs out and logs in from another browser', async () => {
  const browser = new Browser(visitor);
  expect((await browser.send('GET')).body).toEqual({ account: null });
  const made = await browser.register('٠١١١ ٢٣٤ ٥٦٧٨');
  expect([made.status, made.body.account]).toMatchObject([201, { name: 'منى أحمد', phone: PHONE }]);
  expect((await browser.send('GET')).body).toEqual(made.body);
  expect((await browser.send('POST', '/logout')).body).toEqual({ account: null });
  expect((await browser.send('GET')).body).toEqual({ account: null });

  const other = new Browser(visitor);
  expect((await other.logIn()).body).toEqual(made.body);
  expect(await other.id()).toBe(made.body.account.id);
});

it('keeps the calls made while logged in, and none of a guest', async () => {
  const browser = new Browser(visitor);
  await talk();
  await browser.register();
  expect(await browser.calls()).toEqual([]);
  const first = await talk(await browser.id());
  api.clock.forward(60);
  const second = await talk(await browser.id());
  await talk();
  expect((await browser.calls()).map((call) => call.id as string)).toEqual([second, first]);
  const { body } = await browser.send('GET', `/calls/${first}`);
  expect(body).toEqual({
    call: { id: first, startedAt: '2026-12-28T12:00:00+02:00', state: 'ended', result: 'answered' },
    transcript,
  });
});

it('shows a patient nothing of a guest, of another patient, or after logging out', async () => {
  const guest = await talk();
  const mona = new Browser(visitor);
  await mona.register();
  const monas = await talk(await mona.id());
  const omar = new Browser(visitor);
  await omar.register('01055555555', 'عمر خالد');
  expect(await omar.calls()).toEqual([]);
  for (const id of [guest, monas]) expect((await omar.send('GET', `/calls/${id}`)).status).toBe(404);

  await mona.send('POST', '/logout');
  expect(errorCode(await mona.send('GET', '/calls'))).toBe('not_logged_in');
  expect(errorCode(await mona.send('GET', `/calls/${monas}`))).toBe('not_logged_in');
});

it('shows a new account nothing that the clinic already has on that number', async () => {
  const { mona } = await visitor.doctors();
  const call = await visitor.startCall();
  await call.booked(mona, '2026-12-29T18:00:00+02:00', { patientName: 'منى أحمد', patientPhone: PHONE });
  await call.end();
  const browser = new Browser(visitor);
  await browser.register();
  expect(await browser.calls()).toEqual([]);
});

it('refuses a second account on a number, and a wrong number or password', async () => {
  const browser = new Browser(visitor);
  await browser.register();
  expect(errorCode(await new Browser(visitor).register('+201112345678', 'حد تاني'))).toBe('account_exists');
  expect(errorCode(await browser.register('12'))).toBe('invalid_phone');
  const wrong = await new Browser(visitor).logIn('غلط');
  const unknown = await new Browser(visitor).logIn(PASSWORD, '01055555555');
  expect([errorCode(wrong), wrong.body]).toEqual(['wrong_login', unknown.body]);
  const short = await browser.send('POST', '', { name: 'منى أحمد', phone: '01055555555', password: '1234567' });
  expect(errorCode(short)).toBe('validation_failed');
});

it('makes one account when two are sent at once', async () => {
  const answers = await Promise.all([new Browser(visitor).register(), new Browser(visitor).register()]);
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
});

it('closes the account for 15 minutes after five wrong passwords, also when they come at once', async () => {
  const browser = new Browser(visitor);
  await browser.register();
  const answers = await Promise.all(Array.from({ length: 8 }, () => new Browser(visitor).logIn('غلط')));
  expect(answers.map(errorCode).sort()).toEqual([
    ...Array<string>(3).fill('too_many_logins'),
    ...Array<string>(5).fill('wrong_login'),
  ]);
  const closed = await new Browser(visitor).logIn();
  expect([closed.status, closed.body.error.details]).toEqual([429, { resetsAt: '2026-12-28T12:15:00+02:00' }]);
  // Someone else's guesses do not log the patient out.
  expect((await browser.send('GET')).body.account).not.toBeNull();
  api.clock.forward(15 * 60);
  expect((await new Browser(visitor).logIn()).status).toBe(200);
});

it('forgets wrong passwords after the right one', async () => {
  await new Browser(visitor).register();
  for (let round = 0; round < 2; round++) {
    for (let wrong = 0; wrong < 4; wrong++) expect(errorCode(await new Browser(visitor).logIn('غلط'))).toBe('wrong_login');
    expect((await new Browser(visitor).logIn()).status).toBe(200);
  }
});

it('saves no password as it was typed', async () => {
  await new Browser(visitor).register();
  const { rows } = await api.db.query('SELECT * FROM patient_accounts WHERE clinic_id = $1', [visitor.clinicId]);
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(PASSWORD);
});

it('trusts only its own cookie, in its own clinic copy', async () => {
  const browser = new Browser(visitor);
  const made = await browser.register();
  expect(made.headers.get('set-cookie')).toMatch(/^cvr_patient=[^;]+; HttpOnly; SameSite=Lax; Path=\/;/);
  const good = browser.cookie;
  browser.cookie = `${good.slice(0, -2)}xx`;
  expect((await browser.send('GET')).body).toEqual({ account: null });
  // A signature made for a visitor does not open an account.
  browser.cookie = visitor.cookie.replace('cvr_visitor', 'cvr_patient');
  expect((await browser.send('GET')).body).toEqual({ account: null });

  const elsewhere = new Browser(await api.visitor());
  elsewhere.cookie = good;
  expect((await elsewhere.send('GET')).body).toEqual({ account: null });
  expect(errorCode(await elsewhere.logIn())).toBe('wrong_login');
  // Nor does a call in another copy land in the account.
  const call = await elsewhere.of.startCall(made.body.account.id as string);
  await call.end();
  browser.cookie = good;
  expect(await browser.calls()).toEqual([]);
});

it('shows the clinic the calls of an account on the page of the same patient', async () => {
  const { body: mona } = await visitor.request('POST', '/patients', { name: 'مني احمد', phone: PHONE });
  const { body: ali } = await visitor.request('POST', '/patients', { name: 'علي أحمد', phone: PHONE });
  const browser = new Browser(visitor);
  await browser.register();
  const call = await talk(await browser.id());
  await talk();
  const calls = async (id: string) => (await visitor.get(`/patients/${id}`)).body.calls as Body[];
  expect(await calls(mona.id as string)).toMatchObject([{ id: call }]);
  expect(await calls(ali.id as string)).toEqual([]);
});
