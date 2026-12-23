import { useT } from '../lib/i18n';
import { Icon } from '../components/icons';
import RepairCatalog from '../components/repair/RepairCatalog';
import SecurityScan from '../components/repair/SecurityScan';
import InstalledApps from '../components/repair/InstalledApps';
import JunkCleaner from '../components/boost/JunkCleaner';
import StartupManager from '../components/boost/StartupManager';
import GameBoost from '../components/boost/GameBoost';
import ProcessList from '../components/boost/ProcessList';
import ScheduledClean from '../components/boost/ScheduledClean';
import GameProfiles from '../components/boost/GameProfiles';

/**
 * Onar (1.1.0, item 7).
 *
 * Four things moved here from Performans — the junk cleaner, the startup manager, the game toggles and
 * the process table — because Performans is now an information panel and every one of these *does*
 * something. Two more follow them for the same reason: the weekly job and the game profiles.
 * The new half is the catalogue of 28 Windows repairs (src/main/repair.js) and, under it, the layered
 * security scan (src/main/security.js) that reads the machine without touching it.
 * 1.3.0 adds the installed apps manager (src/main/installed.js) under the task list: registry
 * uninstall keys, search, sort and an uninstall that opens the vendor's own window behind a confirm.
 */
export default function RepairPage() {
  const t = useT();
  return (
    <div className="grid gap-4" data-repair-page>
      <div className="flex items-start gap-3 rounded-2xl bg-card px-4 py-3 ring-1 ring-border">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
          <Icon name="wrench" size={17} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[14.5px] font-semibold">{t('rp.page.title')}</div>
          <div className="mt-0.5 text-[11.5px] text-muted-foreground">{t('rp.page.desc')}</div>
        </div>
      </div>

      <RepairCatalog />

      <Section icon="shield-alert" title={t('rp.page.security')} desc={t('rp.page.securityDesc')}>
        <SecurityScan />
      </Section>

      <Section icon="eraser" title={t('rp.page.cleaning')} desc={t('rp.page.cleaningDesc')}>
        <div className="grid items-start gap-4 xl:grid-cols-[1.15fr_1fr]">
          <JunkCleaner />
          <div className="grid gap-4 content-start">
            <StartupManager />
            <GameBoost />
          </div>
        </div>
      </Section>

      <Section icon="list-checks" title={t('rp.page.tasks')} desc={t('rp.page.tasksDesc')}>
        <ProcessList />
      </Section>

      <Section icon="package" title={t('rp.page.apps')} desc={t('rp.page.appsDesc')}>
        <InstalledApps />
      </Section>

      <Section icon="calendar" title={t('rp.page.maintenance')} desc={t('rp.page.maintenanceDesc')}>
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <ScheduledClean />
          <GameProfiles />
        </div>
      </Section>
    </div>
  );
}

function Section({ icon, title, desc, children }) {
  return (
    <section className="grid gap-2.5" data-repair-section={title}>
      <div className="flex items-center gap-2 text-[12.5px] font-medium text-muted-foreground">
        <Icon name={icon} size={14} />
        {title}
        <span className="truncate text-[11px] font-normal text-muted-foreground/75">· {desc}</span>
      </div>
      {children}
    </section>
  );
}
