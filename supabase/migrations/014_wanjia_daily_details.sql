-- The scheduler already writes the verified D-1 cache. Preserve its observation day.
-- No jobs or credentials. Only store one daily detail batch per user and business day.
set local lock_timeout='4s';
create unique index zos_wanjia_one_valid_daily on public.zos_wanjia_history_batches(user_id,business_date)
 where source_kind='daily_increment' and validation_status='validated';
create function zos_observation_private.capture_wanjia_detail()
returns trigger language plpgsql security invoker set search_path='' as $f$
declare
 p jsonb:=new.payload;
 d jsonb:=p->'dataStatus';
 h jsonb:=p->'health';
 items jsonb:=p#>'{latestSnapshot,records}';
 observed date:=(new.fetched_at at time zone 'Asia/Shanghai')::date;
 biz text:=to_char(observed-1,'YYYY-MM-DD');
 n integer;
 paid numeric;
 redeemed numeric;
 active integer;
 bid bigint;
 inserted integer;
 batch text;
begin
 if new.source is distinct from 'wanjia' or p->>'contractVersion' is distinct from '1.4'
    or p->>'mode' is distinct from 'read_only' or coalesce(p->>'source','wanjia')<>'wanjia'
    or p->>'safeCode' is not null or h->>'safeCode' is not null
    or coalesce(h->>'state','synced')<>'synced' or coalesce(p->>'state','synced')<>'synced'
    or d->>'state' is distinct from 'historical_snapshot' or d->>'validation' is distinct from 'passed'
    or d->'singleDay' is distinct from 'true'::jsonb or d->>'dataDate' is distinct from biz
    or p#>>'{latestSnapshot,dataDate}' is distinct from biz
    or jsonb_typeof(items) is distinct from 'array'
    or new.expires_at is null or new.expires_at<=new.fetched_at or new.fetched_at is null
    or h->>'lastSuccessAt' is null then return new; end if;
 if (h->>'lastSuccessAt')::timestamptz not between new.fetched_at-interval '5 minutes' and new.fetched_at+interval '2 seconds' then return new; end if;
 if exists(select from public.zos_wanjia_history_batches
           where user_id=new.user_id and business_date=observed-1 and source_kind='daily_increment') then return new; end if;
 n:=jsonb_array_length(items);
 if n=0 or d->'latestRecordCount' is distinct from to_jsonb(n) or h->'recordCount' is distinct from to_jsonb(n) then return new; end if;
 if exists(select 1 from jsonb_array_elements(items) r where
   r->>'dataDate' is distinct from biz or nullif(trim(r->>'merchantId'),'') is null or nullif(trim(r->>'syncBatchId'),'') is null
   or jsonb_typeof(r->'paymentGmv') is distinct from 'number' or jsonb_typeof(r->'redeemedGmv') is distinct from 'number'
   or r->>'privacy' in ('private','life','personal','local_only') or r->>'scope' in ('private','life','personal')
   or r->>'company'='life' or r->>'confidentiality'='private' or r->>'status' in ('deleted','cancelled','canceled','archived','void')
   or upper(r->>'agentId')='REL-001' or upper(r#>>'{agentContext,agentId}')='REL-001'
   or coalesce(r#>>'{agentContext,localOnly}','false')<>'false'
   or exists(select 1 from unnest(array['private','deleted','archived','localOnly','deletedAt','archivedAt']) key where coalesce(r->>key,'false') not in ('false',''))
 ) then return new; end if;
 select sum(round((r->>'paymentGmv')::numeric,2)),sum(round((r->>'redeemedGmv')::numeric,2)),count(*) filter(where (r->>'paymentGmv')::numeric>0)
 into paid,redeemed,active from jsonb_array_elements(items) r
 having count(distinct trim(r->>'merchantId'))=n and count(distinct r->>'syncBatchId')=1
 and min((r->>'paymentGmv')::numeric)>=0 and min((r->>'redeemedGmv')::numeric)>=0
 and sum(round((r->>'paymentGmv')::numeric,2))=round(sum((r->>'paymentGmv')::numeric),2);
 if not found then return new; end if;

 batch:=items#>>'{0,syncBatchId}';
 if batch !~ ('^'||biz||'-[a-f0-9]{12}$') or exists (
  select 1 from jsonb_array_elements(items) r
  where r->>'merchantId' !~ '^[0-9]+$' or nullif(trim(r->>'merchantName'),'') is null
     or exists (select 1 from unnest(array['paymentGmv','redeemedGmv','refundGmv','livePaymentGmv','videoDirectPaymentGmv']) k
       where jsonb_typeof(r->k) is distinct from 'number' or (r->>k)::numeric<0
          or (r->>k)::numeric<>round((r->>k)::numeric,2))
 ) then return new; end if;
 -- The matched snapshot trigger runs before this one (alphabetical ordering).
 if array[active::numeric,paid,redeemed] is distinct from (
    select array_agg(metric_value order by metric_key) from public.zos_business_snapshots
    where user_id=new.user_id and source='wanjia' and captured_on=observed
      and contract_version='matched-d1.v1'
      and metric_key in ('wanjia.matchedActiveMerchants','wanjia.matchedPaymentGmv','wanjia.matchedRedeemedGmv')
 ) then return new; end if;
 -- Fingerprint the canonical cache input, never claim it is the original XLSX digest.
 insert into public.zos_wanjia_history_batches
   (user_id,source_sha256,source_name,business_date,row_count,source_kind,validation_status,validated_at)
 values (new.user_id,encode(sha256(convert_to(items::text,'UTF8')),'hex'),
    'ZOS cache · '||batch,observed-1,n,'daily_increment','validated',new.fetched_at)
 on conflict do nothing returning id into bid;
 if bid is null then return new; end if;
 insert into public.zos_wanjia_history_rows(batch_id,merchant_id,merchant_name,industry,owner,cooperation_type,
  payment_gmv,redeemed_gmv,refund_gmv,video_payment_gmv,live_payment_gmv,exception)
 select bid,r->>'merchantId',r->>'merchantName',r->>'industry',r->>'owner',r->>'cooperationType',
  (r->>'paymentGmv')::numeric,(r->>'redeemedGmv')::numeric,(r->>'refundGmv')::numeric,
  (r->>'videoDirectPaymentGmv')::numeric,(r->>'livePaymentGmv')::numeric,
  coalesce(trim(r->>'anomalyFlag'),'') not in ('','正常','无','false','0')
 from jsonb_array_elements(items) r;
 get diagnostics inserted=row_count;
 if inserted<>n then raise exception 'detail_count_mismatch'; end if;
 return new;
exception when others then
 -- Roll back both inserts, leave the original cache refresh available for retry.
 raise warning 'zos_wanjia_detail_skipped code=%',sqlstate;
 return new;
end $f$;
revoke all on function zos_observation_private.capture_wanjia_detail() from public,anon,authenticated,service_role;
create trigger zos_wanjia_detail_capture after insert or update on public.zos_business_cache
for each row when(new.source='wanjia') execute function zos_observation_private.capture_wanjia_detail();
