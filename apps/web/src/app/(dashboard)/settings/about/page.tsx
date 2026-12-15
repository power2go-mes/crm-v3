import { Info, ShieldCheck, Tag } from 'lucide-react';
import { PageContainer } from '@/components/shell/page-container';
import { PageHeader } from '@/components/shell/page-header';
import { PRODUCT_MODULE_VERSIONS, PRODUCT_VERSION } from '@/lib/version-registry';

export default function AboutSettingsPage() {
  return (
    <PageContainer>
      <PageHeader title="About FINLONEXA CRM" subtitle="Product version, module versions, and release rules." />
      <div className="space-y-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-indigo-50 p-3 text-indigo-600"><Info className="h-5 w-5" /></div>
            <div><p className="text-xs font-bold uppercase tracking-wider text-slate-400">Current release</p><h2 className="text-2xl font-bold text-slate-900">FINLONEXA CRM <span className="text-indigo-600">v{PRODUCT_VERSION}</span></h2></div>
          </div>
          <p className="mt-4 text-sm text-slate-600">Versions are tracked independently so a change to one subsystem does not imply that every subsystem changed.</p>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-900"><Tag className="h-5 w-5 text-indigo-600" /> Module versions</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {PRODUCT_MODULE_VERSIONS.map((module) => <article key={module.name} className="rounded-xl border border-slate-100 bg-slate-50 p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{module.name}</h3><p className="mt-1 text-sm text-slate-600">{module.description}</p></div><span className="shrink-0 rounded-full bg-indigo-100 px-2.5 py-1 font-mono text-xs font-bold text-indigo-700">v{module.version}</span></div><p className="mt-3 text-xs font-medium text-slate-400">Owner: {module.ownership}</p></article>)}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-slate-900"><ShieldCheck className="h-5 w-5 text-emerald-600" /> Versioning rule</h2>
          <p className="text-sm text-slate-600">Use <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">MAJOR.MINOR.PATCH</code>: patch for fixes, minor for backward-compatible features, and major for breaking changes. When a module changes, increment only that module and update its release notes.</p>
        </section>
      </div>
    </PageContainer>
  );
}
