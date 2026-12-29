import Link from "@/components/admin/link";
import { OfficeCard } from "@/components/admin/office-card";
import { OfficeEditor, type OfficeData } from "@/components/admin/office-editor";
import { Page } from "@/components/admin/ui";
import { OFFICE_STATUSES } from "@/lib/admin-meta";
import { createClient } from "@/lib/supabase/server";
import type { Img } from "@/lib/types";

const LIBRARY: Img[] = [{ src: "uploads/931cc9ac-0ab6-4c0b-9206-25caa380dab7.JPG", he: "משרד פרטי במתחם", en: "A private office at AOS" }];
const imgs = (v: unknown) => (Array.isArray(v) ? (v as Img[]) : []);

/** All offices at a glance, or one office's editor when `?o=` names it. */
export default async function OfficesAdmin({ searchParams }: PageProps<"/admin/offices">) {
  const sp = await searchParams;
  const want = Array.isArray(sp.o) ? sp.o[0] : sp.o;
  const supabase = await createClient();
  const { data: offices } = await supabase.from("offices").select("*").order("sort_order");
  const list = offices ?? [];
  const x = want ? list.find((o) => o.id === want) : undefined;

  if (!x) {
    const { data: adm } = await supabase.from("office_admin").select("office_id,tenant_name");
    const tenants = new Map((adm ?? []).map((a) => [a.office_id, a.tenant_name as string]));
    const count = (s: string) => list.filter((o) => o.status === s).length;
    const unset = count("unset");
    return (
      <Page title="משרדים" lead="סטטוס ותצוגה באתר משנים כאן, ונשמרים מיד. מחיר, תמונות, טקסטים ושוכר משנים ב״עריכה״.">
        <div className="chips">
          {OFFICE_STATUSES.filter(([s]) => count(s) > 0).map(([s, label, tone]) => (
            <span key={s} className={`tag t-${tone}`}>
              {label}: {count(s)}
            </span>
          ))}
        </div>
        {unset > 0 && (
          <div className="flash note">
            {unset === 1 ? "למשרד אחד עוד לא נקבע סטטוס" : `ל־${unset} משרדים עוד לא נקבע סטטוס`}. עד שתבחרו, האתר מציג ״זמינות בבירור״ ומקבל עליהם פניות.
          </div>
        )}
        <div className="office-grid">
          {list.map((o) => (
            <OfficeCard
              key={o.id}
              o={{ id: o.id, name: o.name_he, status: o.status, visible: o.visible, price: Number(o.price ?? 0), mgmtFee: Number(o.mgmt_fee ?? 0), img: imgs(o.images)[0]?.src ?? "", tenant: tenants.get(o.id) ?? "" }}
            />
          ))}
        </div>
      </Page>
    );
  }

  const [{ data: adm }, { data: links }] = await Promise.all([
    supabase.from("office_admin").select("*").eq("office_id", x.id).maybeSingle(),
    supabase.from("office_tenants").select("user_id").eq("office_id", x.id),
  ]);
  const ids = (links ?? []).map((l) => l.user_id);
  const { data: profs } = ids.length ? await supabase.from("profiles").select("id,name,email").in("id", ids) : { data: [] };
  const users = (profs ?? []).map((p) => ({ id: p.id, name: p.name || p.email, email: p.email }));
  const data: OfficeData = {
    id: x.id,
    code: x.code,
    nameHe: x.name_he,
    nameEn: x.name_en,
    descHe: x.desc_he,
    descEn: x.desc_en,
    amenitiesHe: x.amenities_he ?? [],
    amenitiesEn: x.amenities_en ?? [],
    images: imgs(x.images),
    price: Number(x.price ?? 0),
    mgmtFee: Number(x.mgmt_fee ?? 0),
    freeHours: Number(x.free_hours ?? 0),
    hourRate: Number(x.hour_rate ?? 0),
    status: x.status,
    visible: x.visible,
    tenant: { name: adm?.tenant_name ?? "", email: adm?.tenant_email ?? "", phone: adm?.tenant_phone ?? "", since: adm?.tenant_since ?? "", notes: adm?.notes ?? "" },
  };

  return (
    <>
      <Link href="/admin/offices" className="back">
        → לכל המשרדים
      </Link>
      <Page title={data.nameHe}>
        <OfficeEditor key={x.id} office={data} users={users} library={LIBRARY} />
      </Page>
    </>
  );
}
