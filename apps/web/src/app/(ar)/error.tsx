'use client';

export default function ErrorPage() {
  return (
    <main className="mx-auto max-w-text px-16 py-48">
      <h1 className="text-30">الصفحة وقفت</h1>
      <p className="mt-8 mb-24">حصل عطل عندنا. اللي اتحفظ قبل كده موجود. حمّل الصفحة من تاني.</p>
      <button type="button" className="button button-main" onClick={() => window.location.reload()}>
        حمّل الصفحة
      </button>
    </main>
  );
}
