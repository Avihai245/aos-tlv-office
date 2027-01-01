// One-time setup of Amazon SES. GET ?t=<token> returns the setup command for AWS CloudShell; it posts the new, send-only key back here,
// and the key goes straight into Vault. The token works once and expires; see migration ses_setup.
import { createClient } from "npm:@supabase/supabase-js@2";

const SCRIPT = String.raw`
#!/usr/bin/env bash
# Sets up sending from office@aostlv.com in Amazon SES and hands the site a key that can do only that. Run in AWS CloudShell.
main() {
set -euo pipefail
export AWS_PAGER=""
D=aostlv.com; FROM=office@aostlv.com; SET=aos-mail; U=aos-office-mailer
ACC=$(aws sts get-caller-identity --query Account --output text)

# Use the region where the domain is already set up, otherwise eu-central-1.
R=eu-central-1; SEEN='[]'
for r in eu-central-1 eu-west-1 us-east-1 il-central-1; do
  ids=$(aws sesv2 list-email-identities --region $r --query 'EmailIdentities[].{name:IdentityName,sending:SendingEnabled}' --output json 2>/dev/null) || ids='[]'
  [ -n "$ids" ] && [ "$ids" != null ] || ids='[]'
  SEEN=$(jq -c --arg r $r --argjson i "$ids" '. + [{region:$r,identities:$i}]' <<<"$SEEN")
done
FOUND=$(jq -r --arg d $D '[.[]|select(any(.identities[]; .name==$d))|.region][0] // empty' <<<"$SEEN"); [ -z "$FOUND" ] || R=$FOUND
echo "Region: $R"

if [ -z "$FOUND" ]; then
  aws sesv2 get-configuration-set --region $R --configuration-set-name $SET >/dev/null 2>&1 || \
    aws sesv2 create-configuration-set --region $R --configuration-set-name $SET --reputation-options ReputationMetricsEnabled=true \
      --sending-options SendingEnabled=true --suppression-options SuppressedReasons=BOUNCE,COMPLAINT
  aws sesv2 create-email-identity --region $R --email-identity $D --configuration-set-name $SET \
    --dkim-signing-attributes NextSigningKeyLength=RSA_2048_BIT >/dev/null
  aws sesv2 put-email-identity-mail-from-attributes --region $R --email-identity $D \
    --mail-from-domain bounce.$D --behavior-on-mx-failure USE_DEFAULT_VALUE
fi
ID=$(aws sesv2 get-email-identity --region $R --email-identity $D --output json)
PROD=$(aws sesv2 get-account --region $R --query ProductionAccessEnabled --output text)
# A new SES account may only write to addresses that confirmed it, so ask the office address to confirm.
[ "$PROD" = True ] || aws sesv2 create-email-identity --region $R --email-identity office@sabatiers.com >/dev/null 2>&1 || true

# DNS records: added here when the domain's DNS is in this AWS account, otherwise reported.
MF=$(jq -r '.MailFromAttributes.MailFromDomain // empty' <<<"$ID")
RECS=$(jq -c --arg d $D --arg r $R --arg mf "$MF" '[(.DkimAttributes.Tokens // [])[]|{Name:"\(.)._domainkey.\($d)",Type:"CNAME",TTL:300,ResourceRecords:[{Value:"\(.).dkim.amazonses.com"}]}]
  + (if $mf=="" then [] else [{Name:$mf,Type:"MX",TTL:300,ResourceRecords:[{Value:"10 feedback-smtp.\($r).amazonses.com"}]},{Name:$mf,Type:"TXT",TTL:300,ResourceRecords:[{Value:"\"v=spf1 include:amazonses.com ~all\""}]}] end)' <<<"$ID")
NS=$(curl -fsS "https://dns.google/resolve?name=$D&type=NS" | jq -c '[.Answer[]?.data|rtrimstr(".")|ascii_downcase]') || NS='[]'
DMARC=$(curl -fsS "https://dns.google/resolve?name=_dmarc.$D&type=TXT" | jq -c '[.Answer[]?.data]') || DMARC='["unknown"]'
[ "$DMARC" != '[]' ] || RECS=$(jq -c --arg d $D '. + [{Name:"_dmarc.\($d)",Type:"TXT",TTL:300,ResourceRecords:[{Value:"\"v=DMARC1; p=none\""}]}]' <<<"$RECS")
DNS=manual
for z in $(aws route53 list-hosted-zones-by-name --dns-name $D --query "HostedZones[?Name=='$D.' && !Config.PrivateZone].Id" --output text 2>/dev/null || true); do
  zns=$(aws route53 get-hosted-zone --id "$z" --query 'DelegationSet.NameServers' --output json)
  if [ "$(jq -n --argjson a "$zns" --argjson b "$NS" '[$a[]|ascii_downcase]|any(. as $x|$b|index($x))')" = true ]; then
    if aws route53 change-resource-record-sets --hosted-zone-id "$z" \
      --change-batch "$(jq -c '{Changes:[.[]|{Action:"UPSERT",ResourceRecordSet:.}]}' <<<"$RECS")" >/dev/null; then DNS=route53; fi
  fi
done

# A user that may only send, and only from office@aostlv.com.
aws iam get-user --user-name $U >/dev/null 2>&1 || aws iam create-user --user-name $U >/dev/null
aws iam put-user-policy --user-name $U --policy-name send-as-office-aostlv --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"ses:SendEmail\",\"Resource\":[\"arn:aws:ses:$R:$ACC:identity/*\",\"arn:aws:ses:$R:$ACC:configuration-set/*\"],\"Condition\":{\"StringEquals\":{\"ses:FromAddress\":\"$FROM\"}}}]}"
# Keys left over from an earlier, unfinished run of this command.
for k in $(aws iam list-access-keys --user-name $U --query 'AccessKeyMetadata[].AccessKeyId' --output text); do aws iam delete-access-key --user-name $U --access-key-id "$k"; done
KEY=$(aws iam create-access-key --user-name $U --query AccessKey --output json)

REPORT=$(jq -c --arg r $R --arg p "$PROD" --arg dns $DNS --argjson ns "$NS" --argjson recs "$RECS" --argjson seen "$SEEN" \
  '{region:$r,production:$p,dns:$dns,nameservers:$ns,records:$recs,identities:$seen,verified:.VerifiedForSendingStatus,dkim:.DkimAttributes.Status,mailFrom:.MailFromAttributes,policy:.Policies}' <<<"$ID")
jq -c --arg t "$TOKEN" --arg r $R --argjson rep "$REPORT" '{token:$t,key:.AccessKeyId,secret:.SecretAccessKey,region:$r,report:$rep}' <<<"$KEY" \
  | curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$URL" >/dev/null
echo; echo "DONE. You can close this window and go back to Claude."
}
`.trimStart();

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const no = () => new Response("This link has expired or was already used.\n", { status: 403 });

Deno.serve(async (req) => {
  if (req.method === "GET") {
    const token = new URL(req.url).searchParams.get("t") ?? "";
    if (!/^[0-9a-f]{40}$/.test(token)) return no();
    const { data } = await db.rpc("ses_setup_valid", { p_token: token });
    if (data !== true) return no();
    const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/ses-setup`;
    return new Response(`${SCRIPT}TOKEN=${token}\nURL=${url}\nmain </dev/null\n`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (req.method !== "POST") return no();
  const b = await req.json().catch(() => null);
  if (!b?.token) return no();
  const { data } = await db.rpc("ses_setup_save", { p_token: String(b.token), p_key: String(b.key), p_secret: String(b.secret), p_region: String(b.region), p_report: b.report ?? null });
  return data === true ? new Response("ok\n") : no();
});
