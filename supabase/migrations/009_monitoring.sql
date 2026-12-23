-- Subject monitoring: relevance + priority columns, keyword metadata, source health, bounded subject searches, stats, keyword seed.
-- Idempotent; no data is deleted; manually entered keywords are never overwritten (unique (topic_id, keyword) + ON CONFLICT DO NOTHING).
alter table topic_keywords add column if not exists kind text not null default 'keyword' check (kind in ('keyword','hashtag'));
alter table topic_keywords add column if not exists lang text;
alter table topic_keywords add column if not exists source text not null default 'manual' check (source in ('manual','generated'));

alter table news_items add column if not exists relevance_score int check (relevance_score between 0 and 100);
alter table news_items add column if not exists priority text check (priority in ('high','medium','low','general'));
alter table news_items add column if not exists classified_at timestamptz;
create index if not exists news_items_priority_idx on news_items (priority, published_at desc);
create index if not exists news_items_unclassified_idx on news_items (published_at desc) where classified_at is null;
create index if not exists news_items_source_idx on news_items (source, published_at desc);

alter table news_topic_matches add column if not exists relevance_score int;
alter table news_topic_matches add column if not exists priority text;
alter table news_topic_matches add column if not exists evidence jsonb;
alter table news_topic_matches add column if not exists method text not null default 'keyword';
alter table news_topic_matches add column if not exists classified_at timestamptz;
create index if not exists news_topic_matches_topic_idx on news_topic_matches (topic_id, relevance_score desc);

alter table rss_feeds add column if not exists retry_after_at timestamptz;     -- do not try before (Retry-After / back-off)
alter table rss_feeds add column if not exists last_http_status int;

create table if not exists subject_queries (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references topics on delete cascade,
  lang text not null check (lang in ('hi','en')),
  query text not null,
  enabled boolean not null default true,
  last_run_at timestamptz, last_count int, failure_count int not null default 0, last_error text, retry_after_at timestamptz,
  unique (topic_id, lang)
);
alter table subject_queries enable row level security;
drop policy if exists subject_queries_read on subject_queries;
create policy subject_queries_read on subject_queries for select to authenticated using (true);
grant select on subject_queries to authenticated;
grant all on subject_queries to service_role;

-- Bulk, server-only classification update (used by the backfill). Never overrides a sentiment that was already set.
create or replace function apply_classification(items jsonb) returns int language plpgsql security definer set search_path = public as $$
declare c int;
begin
  update news_items n set
    sentiment = case when n.sentiment = 'unclassified' then coalesce(x.sentiment, n.sentiment) else n.sentiment end,
    relevance_score = x.relevance_score, priority = x.priority, classified_at = now()
  from jsonb_to_recordset(items) as x(id uuid, sentiment text, relevance_score int, priority text)
  where n.id = x.id;
  get diagnostics c = row_count;
  return c;
end $$;
revoke execute on function apply_classification(jsonb) from public, anon, authenticated;
grant execute on function apply_classification(jsonb) to service_role;

-- Dashboard aggregates computed in the database (SECURITY INVOKER: the caller's RLS applies). Day buckets use Asia/Kolkata.
create or replace function monitoring_stats(p_from timestamptz, p_to timestamptz) returns jsonb language sql stable security invoker set search_path = public as $$
  with n as (select id, source, platform, sentiment, coalesce(priority, 'general') as priority, published_at from news_items where published_at >= p_from and published_at < p_to)
  select jsonb_build_object(
    'total', (select count(*) from n),
    'topics_matched', (select count(distinct m.topic_id) from news_topic_matches m join n on n.id = m.news_id where coalesce(m.relevance_score, 40) >= 40),
    'relevant', (select count(*) from n where priority <> 'general'),
    'by_priority', (select coalesce(jsonb_object_agg(priority, c), '{}'::jsonb) from (select priority, count(*) c from n group by 1) x),
    'by_sentiment', (select coalesce(jsonb_object_agg(sentiment, c), '{}'::jsonb) from (select sentiment, count(*) c from n where priority <> 'general' group by 1) x),
    'by_platform', (select coalesce(jsonb_object_agg(platform, c), '{}'::jsonb) from (select platform, count(*) c from n group by 1) x),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'count', c) order by d), '[]'::jsonb) from (select (published_at at time zone 'Asia/Kolkata')::date d, count(*) c from n where priority <> 'general' group by 1) x),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'count', c) order by c desc), '[]'::jsonb) from (select source, count(*) c from n where priority <> 'general' group by 1 order by c desc limit 10) x),
    'by_topic', (select coalesce(jsonb_agg(jsonb_build_object('topic', name_hi, 'count', c) order by c desc), '[]'::jsonb) from (select t.name_hi, count(distinct m.news_id) c from news_topic_matches m join n on n.id = m.news_id join topics t on t.id = m.topic_id where coalesce(m.relevance_score, 40) >= 40 group by 1 order by c desc limit 15) x)
  )
$$;
grant execute on function monitoring_stats(timestamptz, timestamptz) to authenticated, service_role;

-- Keyword seed for the 45 existing subjects, matched by topic position (names are never edited or re-created).
-- Subject 7 only gets keywords for its CONFIRMED wording ("राष्ट्रीय एकता"); its missing text is not invented.
-- Hindi keywords are 4+ characters (substring matching), English matching is whole-word. Hashtags are stored WITH '#' (kind = 'hashtag')
-- for social search, so they never collide with plain keywords; exclusions curb false matches.
with src(pos, kw, tags, ex) as (values
(1,'मोहन भागवत|Mohan Bhagwat|Mohan Bhagavat|सरसंघचालक|Sarsanghchalak|RSS chief|संघ प्रमुख','MohanBhagwat|RSSChief',null),
(2,'गौ संरक्षण|गौ रक्षा|गौशाला|cow protection|gaushala|नमामि गंगे|Namami Gange|गंगा सफाई|Ganga conservation|भगवद्गीता|श्रीमद्भगवद्गीता|Bhagavad Gita|Vedic|वैदिक|Upanishads|उपनिषद|Puranas|पुराण','NamamiGange|BhagavadGita|CowProtection',null),
(3,'मुगल साम्राज्य|Mughal empire|Mughal era|मुगल काल|औरंगजेब|Aurangzeb|Babur|बाबर|इस्लामी इतिहास|Islamic history|Mughal-era','MughalHistory','Mughlai|मुगलई'),
(4,'जनसंख्या नियंत्रण|population control|जनसंख्या असंतुलन|demographic change|demographic shift|जनसांख्यिकीय परिवर्तन|जनसंख्या नीति|population policy|fertility rate|जनगणना|census|जनसंख्या विस्फोट','PopulationControl|Census',null),
(5,'जम्मू-कश्मीर|जम्मू कश्मीर|Jammu and Kashmir|Jammu & Kashmir|Kashmir|कश्मीरी पंडित|Kashmiri Pandits|अनुच्छेद 370|Article 370|Srinagar|श्रीनगर|अमरनाथ यात्रा|Amarnath Yatra','JammuKashmir|Article370',null),
(6,'रोजगार मेला|Rozgar Mela|employment generation|unemployment rate|बेरोजगारी|job creation|स्टार्टअप|startup India|MSME|लघु उद्योग|labour force survey|स्वरोजगार|self-employment|मुद्रा ऋण|Mudra loan','Employment|Startup|MSME','job vacancy|sarkari result|admit card|answer key|भर्ती परिणाम'),
(7,'राष्ट्रीय एकता|national integration|national unity|एकता दिवस|Rashtriya Ekta Diwas|Statue of Unity|एक भारत श्रेष्ठ भारत|Ek Bharat Shreshtha Bharat','NationalUnity|EkBharatShresthaBharat',null),
(8,'योग दिवस|International Yoga Day|योग शिविर|आयुर्वेद|Ayurveda|आयुष मंत्रालय|Ministry of Ayush|आयुष्मान भारत|Ayushman Bharat|public health|स्वास्थ्य सेवा|traditional medicine|पारंपरिक चिकित्सा|naturopathy|प्राकृतिक चिकित्सा|AIIMS|एम्स अस्पताल','YogaDay|Ayurveda|Ayush|PublicHealth','yoga pants|yoga mat sale'),
(9,'मंदिर संरक्षण|प्राचीन मंदिर|temple heritage|temple restoration|ancient temple|heritage site|धरोहर|विरासत स्थल|Archaeological Survey of India|पुरातत्व सर्वेक्षण|UNESCO World Heritage|मंदिर जीर्णोद्धार|temple renovation|temple corridor|मंदिर कॉरिडोर','HeritageIndia|TempleHeritage','Heritage Foods|heritage hotel'),
(10,'धर्मांतरण|धर्म परिवर्तन|religious conversion|forced conversion|anti-conversion|धर्मांतरण विरोधी कानून|Christian missionary|ईसाई मिशनरी|conversion racket|Freedom of Religion Act|धर्म स्वातंत्र्य अधिनियम','AntiConversion','conversion rate|currency conversion|unit conversion|Churchgate'),
(11,'महापुरुष|great personalities|historical figures|स्वतंत्रता सेनानी|freedom fighters|महाराणा प्रताप|Maharana Pratap|छत्रसाल|Chhatrasal|रानी लक्ष्मीबाई|Rani Lakshmibai|पृथ्वीराज चौहान|Prithviraj Chauhan|भारतीय इतिहास|Indian history|पुण्यतिथि','FreedomFighters|IndianHistory',null),
(12,'हलाल|Halal|हलाल प्रमाणन|halal certification|halal-certified|halal ban','Halal|HalalCertification',null),
(13,'राष्ट्रीय शिक्षा नीति|National Education Policy|NEP 2020|NEP|three-language formula|त्रिभाषा सूत्र|मातृभाषा|mother tongue|हिंदी भाषा|Hindi language|संस्कृत|Sanskrit|भारतीय भाषाएं|regional languages|UGC|CBSE|NCERT|पाठ्यक्रम|school curriculum','NEP2020|Education','admit card|answer key|sarkari|result declared'),
(14,'गुरु पूर्णिमा|Guru Purnima|भगवा ध्वज|saffron flag|Bhagwa Dhwaj|गुरु दक्षिणा|Guru Dakshina|व्यास पूर्णिमा|Vyasa Purnima','GuruPurnima',null),
(15,'किसान सम्मान निधि|PM-Kisan|न्यूनतम समर्थन मूल्य|minimum support price|कृषि|agriculture|जैविक खेती|organic farming|प्राकृतिक खेती|natural farming|ग्रामीण विकास|rural development|ग्राम पंचायत|gram panchayat|फसल बीमा|crop insurance|सिंचाई|irrigation|kharif|rabi','Farmers|Agriculture|RuralIndia',null),
(16,'आज़ादी का अमृत महोत्सव|आजादी का अमृत महोत्सव|स्वाधीनता का अमृत महोत्सव|Azadi Ka Amrit Mahotsav|Amrit Mahotsav|हर घर तिरंगा|Har Ghar Tiranga|आजादी के 75 वर्ष|75 years of independence','AzadiKaAmritMahotsav|HarGharTiranga',null),
(17,'राम मंदिर|Ram Mandir|Ram Temple Ayodhya|राम जन्मभूमि|Ram Janmabhoomi|रामलला|Ram Lalla|अयोध्या राम मंदिर|Ayodhya temple|प्राण प्रतिष्ठा|Pran Pratishtha|अयोध्या दीपोत्सव|Ayodhya Deepotsav|श्रीराम जन्मभूमि तीर्थ क्षेत्र','RamMandir|Ayodhya|RamLalla',null),
(18,'डॉ. हेडगेवार|केशव बलिराम हेडगेवार|Keshav Baliram Hedgewar|Hedgewar|हेडगेवार|आद्य सरसंघचालक|RSS founder','Hedgewar',null),
(19,'रामायण|Ramayana|श्रीराम|Shri Ram|Lord Ram|भगवान राम|रामकथा|Ram Katha|रामचरितमानस|Ramcharitmanas|वाल्मीकि|Valmiki|रामनवमी|Ram Navami|रामलीला|Ramlila','Ramayana|RamNavami|JaiShriRam','Ram Charan|Ram Gopal Varma|Ram Pothineni|Shri Ram College'),
(20,'दत्तोपंत ठेंगड़ी|दत्तोपंत ठेंगडी|Dattopant Thengadi|Thengadi|भारतीय मजदूर संघ|Bharatiya Mazdoor Sangh|स्वदेशी जागरण मंच|Swadeshi Jagran Manch|भारतीय किसान संघ|Bharatiya Kisan Sangh','Thengadi',null),
(21,'पर्यावरण संरक्षण|environment protection|environmental conservation|climate change|जलवायु परिवर्तन|वृक्षारोपण|tree plantation|एक पेड़ माँ के नाम|Ek Ped Maa Ke Naam|जैव विविधता|biodiversity|वन्यजीव संरक्षण|wildlife conservation|वायु प्रदूषण|air pollution|नवीकरणीय ऊर्जा|renewable energy|जल संरक्षण|water conservation|स्वच्छ भारत|Swachh Bharat','Environment|ClimateChange|EkPedMaaKeNaam',null),
(22,'स्वामी विवेकानंद|Swami Vivekananda|Vivekananda|विवेकानंद जयंती|राष्ट्रीय युवा दिवस|National Youth Day|रामकृष्ण मिशन|Ramakrishna Mission','Vivekananda|NationalYouthDay',null),
(23,'सामाजिक समरसता|social harmony|social cohesion|सामाजिक सद्भाव|communal harmony|सांप्रदायिक सौहार्द|सामाजिक न्याय|social justice|social inclusion|समरसता','SocialHarmony|SamajikSamrasta',null),
(24,'महर्षि अरविंद|श्री अरविंद|Sri Aurobindo|Aurobindo Ghose|Auroville|ऑरोविले|Integral Yoga|पूर्ण योग','SriAurobindo|Auroville','Aurobindo Pharma|Aurobindo Realty'),
(25,'विभाजन विभीषिका|विभाजन की विभीषिका|Partition Horrors Remembrance Day|Vibhajan Vibhishika|Partition of India|भारत विभाजन|Partition refugees|विभाजन पीड़ित|Partition survivors|Noakhali|नोआखली|Direct Action Day','PartitionHorrorsRemembranceDay',null),
(26,'वीर सावरकर|विनायक दामोदर सावरकर|Veer Savarkar|Vinayak Damodar Savarkar|Savarkar|सावरकर|Cellular Jail|सेल्युलर जेल|सावरकर जयंती','VeerSavarkar',null),
(27,'तिरंगा|Tricolour|Tiranga|राष्ट्रीय ध्वज|Indian national flag|हर घर तिरंगा|Har Ghar Tiranga|संविधान दिवस|Constitution Day|Samvidhan Diwas|संविधान की प्रस्तावना|Preamble|गणतंत्र दिवस|Republic Day|स्वतंत्रता दिवस|Independence Day|flag code|ध्वज संहिता','Tiranga|ConstitutionDay|RepublicDay',null),
(28,'श्री गुरुजी|गोलवलकर|Golwalkar|M. S. Golwalkar|Madhav Sadashiv Golwalkar|माधव सदाशिव गोलवलकर','Golwalkar',null),
(29,'कुटुंब प्रबोधन|कुटुंब प्रबंधन|Kutumb Prabodhan|पारिवारिक मूल्य|family values|संयुक्त परिवार|joint family|विवाह संस्कार|Hindu marriage|हिंदू विवाह|विवाह परंपरा|marriage rituals|marriage counselling|family counselling|वैवाहिक जीवन','FamilyValues|KutumbPrabodhan','wedding dress|bridal sale|wedding photographer'),
(30,'लव जिहाद|Love Jihad|मतांतरण|anti-conversion law|धर्मांतरण विरोधी कानून|interfaith marriage|अंतरधार्मिक विवाह|Unlawful Conversion of Religion|Freedom of Religion Act','LoveJihad',null),
(31,'मॉब लिंचिंग|mob lynching|lynching|भीड़ हिंसा|mob violence|भीड़ द्वारा हत्या|communal violence|सांप्रदायिक हिंसा|communal clash|सांप्रदायिक दंगा|communal riots','MobLynching',null),
(32,'गीता जयंती|Gita Jayanti|Geeta Jayanti|गीता महोत्सव|International Gita Mahotsav|मोक्षदा एकादशी|Mokshada Ekadashi|गीता उपदेश','GitaJayanti',null),
(33,'राष्ट्रीय स्वयंसेवक संघ|Rashtriya Swayamsevak Sangh|RSS|आरएसएस|संघ शाखा|RSS shakha|स्वयंसेवक|swayamsevak|Sangh Parivar|संघ परिवार|अखिल भारतीय प्रतिनिधि सभा|Akhil Bharatiya Pratinidhi Sabha','RSS|Swayamsevak','RSS feed|RSS reader|RSS link|RSS subscribe|RSS widget|RSS aggregator|rich site summary'),
(34,'हिंदू धर्म|Hindu dharma|Hinduism|हिंदुत्व|Hindutva|सनातन धर्म|Sanatan Dharma|Sanatana Dharma|भारतीय संस्कृति|Indian culture|हिंदू त्योहार|Hindu festivals|कुंभ मेला|Kumbh Mela|महाकुंभ|Maha Kumbh','SanatanDharma|Hindutva|MahaKumbh',null),
(35,'भविष्य का भारत|Future of India|विकसित भारत|Viksit Bharat|विकसित भारत 2047|Viksit Bharat 2047|अमृत काल|Amrit Kaal|India 2047|Bharat 2047','ViksitBharat|India2047',null),
(36,'दत्तात्रेय होसबाले|Dattatreya Hosabale|Datta Hosabale|Dattatreya Hosable|होसबाले|Hosabale|सरकार्यवाह|Sarkaryavah|RSS general secretary','Hosabale',null),
(37,'CAA|नागरिकता संशोधन अधिनियम|Citizenship Amendment Act|नागरिकता संशोधन कानून|CAA rules|CAA implementation|NRC|राष्ट्रीय नागरिक रजिस्टर|National Register of Citizens','CAA|NRC','CAA basketball|CAA tournament|Colonial Athletic|CAA football|Creative Artists Agency|CAA Sports'),
(38,'छत्रपति शिवाजी|Chhatrapati Shivaji|Shivaji Maharaj|शिवाजी महाराज|Hindavi Swarajya|हिंदवी स्वराज्य|Hindu Swarajya Diwas|हिन्दू साम्राज्य दिनोत्सव|Shivrajyabhishek|शिवराज्याभिषेक|रायगढ़ किला|Shiv Jayanti|शिव जयंती','ShivajiMaharaj|HinduSwarajya','Shivaji Park|Shivaji Nagar|Shivaji Maharaj International Airport|Shivaji Maharaj Terminus'),
(39,'भारतीय सेना|Indian Army|भारतीय वायु सेना|Indian Air Force|भारतीय नौसेना|Indian Navy|ऑपरेशन सिंदूर|Operation Sindoor|सर्जिकल स्ट्राइक|surgical strike|नियंत्रण रेखा|Line of Control|कारगिल विजय दिवस|Kargil Vijay Diwas|territorial integrity|सीमा सुरक्षा बल|Border Security Force|सेना दिवस|Army Day|शहीद जवान','IndianArmy|KargilVijayDiwas','US Army|Salvation Army'),
(40,'आपातकाल 1975|Emergency of 1975|1975 Emergency|Indira Gandhi Emergency|संविधान हत्या दिवस|Samvidhan Hatya Diwas|25 जून 1975|MISA|Maintenance of Internal Security Act|लोकतंत्र सेनानी|Loktantra Senani|जयप्रकाश नारायण|Jayaprakash Narayan','Emergency1975|SamvidhanHatyaDiwas','आपातकालीन|emergency room|medical emergency|emergency landing|emergency exit|emergency services|emergency fund|emergency number|emergency meeting'),
(41,'मोपला|Moplah|Mappila|Malabar rebellion|मालाबार विद्रोह|Mappila riots|Wagon tragedy|खिलाफत आंदोलन|Khilafat movement|Variyamkunnath','MoplahRiots',null),
(42,'आतंकवाद|terrorism|आतंकी हमला|terrorist attack|terror attack|नक्सलवाद|Naxalism|नक्सली|Naxal|माओवादी|Maoist|Left Wing Extremism|वामपंथी उग्रवाद|anti-terror|राष्ट्रीय जांच एजेंसी|National Investigation Agency|NIA|UAPA|अर्बन नक्सल|Urban Naxal|बस्तर|Bastar','AntiTerror|Naxal',null),
(43,'अखंड भारत|Akhand Bharat|अखंड भारत संकल्प दिवस|Undivided India','AkhandBharat',null),
(44,'आत्मनिर्भर भारत|Atmanirbhar Bharat|Aatmanirbhar|Self-reliant India|स्वावलंबन|स्वदेशी|Swadeshi|मेक इन इंडिया|Make in India|वोकल फॉर लोकल|Vocal for Local|production linked incentive|PLI scheme|import substitution|आत्मनिर्भरता','AtmanirbharBharat|MakeInIndia|VocalForLocal',null),
(45,'आरक्षण नीति|reservation policy|reservation in jobs|ओबीसी आरक्षण|OBC reservation|ईडब्ल्यूएस आरक्षण|EWS quota|Mandal Commission|मंडल आयोग|क्रीमी लेयर|creamy layer|मराठा आरक्षण|Maratha reservation|महिला आरक्षण|Women''s Reservation Bill|आरक्षण','Reservation|OBCReservation','hotel reservation|train reservation|railway reservation|IRCTC|ticket reservation|table reservation|restaurant reservation|seat reservation|reservation counter|Native American reservation|रेलवे आरक्षण|रेल आरक्षण|आरक्षण टिकट')
), expanded as (
  select pos, unnest(string_to_array(kw, '|')) term, false as ex, 'keyword' as kind from src
  union all select pos, '#' || unnest(string_to_array(tags, '|')), false, 'hashtag' from src where tags is not null
  union all select pos, unnest(string_to_array(ex, '|')), true, 'keyword' from src where ex is not null
)
insert into topic_keywords (topic_id, keyword, is_excluded, kind, lang, source)
select t.id, trim(e.term), e.ex, e.kind, case when e.term ~ '[\u0900-\u097F]' then 'hi' else 'en' end, 'generated'
from topics t join expanded e on e.pos = t.position
where trim(e.term) <> ''
on conflict (topic_id, keyword) do nothing;
