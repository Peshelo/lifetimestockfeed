"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Tab, TabList, TabPanel, TabPanels, Tabs } from "@carbon/react";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";
import { OrganisationTab } from "@/components/admin/OrganisationTab";
import { BranchesTab } from "@/components/admin/BranchesTab";
import { UsersTab } from "@/components/admin/UsersTab";
import { ConfigTab } from "@/components/admin/ConfigTab";
import { RatesTab } from "@/components/admin/RatesTab";
import { ApiKeysTab } from "@/components/admin/ApiKeysTab";
import { ImportsTab } from "@/components/admin/ImportsTab";
import { SecurityTab } from "@/components/admin/SecurityTab";

const TABS = ["organisation", "branches", "users", "config", "rates", "keys", "imports", "security"];

function AdminInner() {
  const { isAdmin } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [index, setIndex] = useState(Math.max(0, TABS.indexOf(params.get("tab") ?? "organisation")));
  useEffect(() => {
    if (!isAdmin) router.replace("/dashboard");
  }, [isAdmin, router]);
  useEffect(() => {
    const i = TABS.indexOf(params.get("tab") ?? "organisation");
    if (i >= 0 && i !== index) setIndex(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  if (!isAdmin) return null;
  return (
    <>
      <PageHeader eyebrow="Administration" title="Configuration and customisation" meta={<span>Organisation registration, branches, users, reporting rules, exchange rates, integration keys, Excel imports, and security: account controls, violation detection and the audit report. Every change is written to the audit trail.</span>} />
      <Tabs selectedIndex={index} onChange={({ selectedIndex }) => { setIndex(selectedIndex); router.replace(`/admin?tab=${TABS[selectedIndex]}`); }}>
        <TabList aria-label="Administration sections" contained>
          <Tab>Organisation</Tab><Tab>Branches</Tab><Tab>Users</Tab><Tab>Configuration</Tab><Tab>Exchange rates</Tab><Tab>API keys</Tab><Tab>Import centre</Tab><Tab>Security &amp; audit</Tab>
        </TabList>
        <TabPanels>
          <TabPanel><OrganisationTab /></TabPanel>
          <TabPanel><BranchesTab /></TabPanel>
          <TabPanel><UsersTab /></TabPanel>
          <TabPanel><ConfigTab /></TabPanel>
          <TabPanel><RatesTab /></TabPanel>
          <TabPanel><ApiKeysTab /></TabPanel>
          <TabPanel><ImportsTab /></TabPanel>
          <TabPanel><SecurityTab /></TabPanel>
        </TabPanels>
      </Tabs>
    </>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={null}>
      <AdminInner />
    </Suspense>
  );
}
