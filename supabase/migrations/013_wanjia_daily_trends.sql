-- Use the same validated daily detail as the history page. Never add two
-- batches for one day, or silently replace an incomplete batch with a snapshot.
create view public.zos_wanjia_daily_trends with (security_invoker=true) as
with batches as (
  select id,user_id,business_date,row_count,validated_at,
         count(*) over(partition by user_id,business_date) as copies
  from public.zos_wanjia_history_batches
  where validation_status='validated' and source_kind='daily_increment'
), daily as (
  select b.user_id,b.business_date,
         (b.validated_at at time zone 'Asia/Shanghai')::date as captured_on,
         sum(r.payment_gmv) as paid,sum(r.redeemed_gmv) as redeemed,
         count(*) filter(where r.payment_gmv>0) as active
  from batches b join public.zos_wanjia_history_rows r on r.batch_id=b.id
  where b.copies=1 and b.validated_at is not null
  group by b.user_id,b.business_date,b.validated_at,b.row_count
  having count(*)=b.row_count and count(distinct nullif(trim(r.merchant_id),''))=b.row_count
     and count(r.payment_gmv)=b.row_count and count(r.redeemed_gmv)=b.row_count
     and min(r.payment_gmv)>=0 and min(r.redeemed_gmv)>=0
)
select d.user_id,'wanjia'::text as source,d.business_date,d.captured_on,
       m.metric_key,m.metric_value,'matched-detail.v1'::text as contract_version
from daily d cross join lateral (values
  ('wanjia.matchedPaymentGmv',d.paid),('wanjia.matchedRedeemedGmv',d.redeemed),
  ('wanjia.matchedActiveMerchants',d.active::numeric)
) m(metric_key,metric_value)
union all
select s.user_id,s.source,s.captured_on-1,s.captured_on,s.metric_key,s.metric_value,s.contract_version
from public.zos_business_snapshots s
where s.source='wanjia' and s.contract_version='matched-d1.v1'
  and s.metric_key in ('wanjia.matchedPaymentGmv','wanjia.matchedRedeemedGmv','wanjia.matchedActiveMerchants')
  and not exists (select from batches b where b.user_id=s.user_id and b.business_date=s.captured_on-1);
revoke all on public.zos_wanjia_daily_trends from public,anon,authenticated;
grant select on public.zos_wanjia_daily_trends to authenticated;
