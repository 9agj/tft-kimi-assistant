// 仅翻译正式聚类中的英文名称。未知名称不按编号、图片或其他站点匹配。
const names=new Map(`Ahri|阿狸
Akali|阿卡丽
Alistar|阿利斯塔
Alune|拉露恩
Amumu|阿木木
Annie|安妮
Aphelios|厄斐琉斯
Ashe|艾希
Aurora|阿萝拉
Bard|巴德
Baron Nashor|纳什男爵
Braum|布隆
Briar|贝蕾亚
Camille|卡蜜尔
Dr. Mundo|蒙多医生
Draven|德莱文
Ekko|艾克
Elise|伊莉丝
Evelynn|伊芙琳
Ezreal|伊泽瑞尔
Galio|加里奥
Garen|盖伦
Gnar|纳尔
Gragas|古拉加斯
Graves|格雷福斯
Gwen|格温
Illaoi|俄洛伊
Janna|迦娜
Jax|贾克斯
Jhin|烬
Jinx|金克丝
K'Sante|奎桑提
Kai'Sa|卡莎
Karthus|卡尔萨斯
Katarina|卡特琳娜
Kayle|凯尔
Kayn|凯隐
Kennen|凯南
Kobuko|可酷伯
Lee Sin|李青
Leona|蕾欧娜
Lillia|莉莉娅
Locke|洛克
Lucian|卢锡安
Lulu|璐璐
Lux|拉克丝
Malzahar|玛尔扎哈
Mel|梅尔
Miss Fortune|厄运小姐
Mordekaiser|莫德凯撒
Nasus|内瑟斯
Neeko|妮蔻
Nidalee|奈德丽
Nunu & Willump|努努和威朗普
Olaf|奥拉夫
Pyke|派克
Qiyana|奇亚娜
Rakan|洛
Rell|芮尔
Renata Glasc|烈娜塔·戈拉斯克
Renekton|雷克顿
Samira|莎弥拉
Senna|赛娜
Seraphine|萨勒芬妮
Sett|瑟提
Shyvana|希瓦娜
Smeech|史密奇
Sona|娑娜
Swain|斯维因
Syndra|辛德拉
Taliyah|塔莉垭
Taric|塔里克
Teemo|提莫
Thresh|锤石
Tibbers|提伯斯
Tristana|崔丝塔娜
Twisted Fate|崔斯特
Varus|韦鲁斯
Vayne|薇恩
Vi|蔚
Viego|佛耶戈
Vladimir|弗拉基米尔
Wukong|孙悟空
Xayah|霞
Yasuo|亚索
Yone|永恩
Yorick|约里克
Yunara|芸阿娜
Yuumi|悠米
Zac|扎克
Zeri|泽丽
Ziggs|吉格斯
Zoe|佐伊
The Beast Who Devours All Song|吞噬万曲之兽
Freestyle|自由说唱
Country|乡村音乐
Emo|情绪摇滚
One Monster Band|独兽乐队
Record Mogul|唱片大亨
Synthwave|合成器浪潮
Melodic Heart|旋律之心
Windblessed|风之祝福
Composer|作曲家
8-Bit|八比特
Mariachi|墨西哥乐队
Disco|迪斯科
Boy Band|男团
Beat Master|节拍大师
Indie|独立音乐
Rising Star|新星
Superstar|巨星
Producer|制作人
Hype Man|气氛担当
Tango|探戈
Goth|哥特
Arcanist|法师
Bodyguard|护卫
Choreographer|编舞师
Collab|合作演出
Rock|摇滚
EDM|电子舞曲
Encore|返场
Frontman|主唱
Hyperpop|高能流行
Heartsteel|心之钢
Gu Feng|国风
Hitmaker|金曲制作人
Illbeats|大触打击乐
Ionic Spark|离子火花
Jazz|爵士乐
Juggernaut|主宰
K/DA|虚拟女团
Manager|经纪人
Slayer|杀手
Mystical Instrument|神秘乐器
Beach Pop|海滩流行
Pentakill|五杀乐队
Prodigy|天才
Renegade|叛逆者
R&B|节奏布鲁斯
Swiftstriker|迅击手
Trickshot|花式射手
True Damage|真实伤害
Classical|古典乐`.split('\n').map(line=>{
  const [key,value]=line.split('|')
  return /** @type {[string,string]} */ ([key,value])
}))
export const translated=name=>names.get(name)

// 统计键语义译名，不是国服商品名。只匹配具体键；光明版保留标记。
const equipment={
  AdaptiveHelm:'适应性头盔',ArchangelsStaff:'大天使之杖',Bloodthirster:'饮血剑',BlueBuff:'蓝霸符',BrambleVest:'荆棘背心',Crownguard:'冕卫',Deathblade:'死亡之刃',DragonsClaw:'巨龙之爪',EdgeOfNight:'夜之锋刃',Evenshroud:'薄暮法袍',GargoyleStoneplate:'石像鬼石板甲',GiantSlayer:'巨人杀手',GuinsoosRageblade:'鬼索的狂暴之刃',HandOfJustice:'正义之手',HextechGunblade:'海克斯科技枪刃',InfinityEdge:'无尽之刃',IonicSpark:'离子火花',JeweledGauntlet:'珠光护手',KrakensFury:'海妖之怒',LastWhisper:'最后的轻语',Morellonomicon:'莫雷洛秘典',NashorsTooth:'纳什之牙',ProtectorsVow:'圣盾使的誓约',Quicksilver:'水银',RabadonsDeathcap:'灭世者的死亡之帽',RedBuff:'红霸符',SpearOfShojin:'朔极之矛',SpiritVisage:'振奋盔甲',SteadfastHeart:'坚定之心',SteraksGage:'斯特拉克的挑战护手',StrikersFlail:'强袭者链枷',SunfireCape:'日炎斗篷',ThiefsGloves:'窃贼手套',TitansResolve:'泰坦的坚决',VoidStaff:'虚空之杖',WarmogsArmor:'狂徒铠甲',
  ChaliceOfPower:'能量圣杯',RanduinsOmen:'兰顿之兆',TacticiansCape:'战术师披风',TacticiansCrown:'战术师之冠',TacticiansShield:'战术师之盾',ZZRotPortal:'兹若特传送门',ZekesHerald:'基克的先驱',
  Bard19_UniqueItem:'巴德专属道具',Heavenscale19_DangerousItem:'天龙危险道具',Heavenscale19_HeavenlyPrayer:'天龙祈愿',
  Component_BFSword:'暴风大剑',Component_ChainVest:'锁子甲',Component_FryingPan:'平底锅',Component_GiantsBelt:'巨人腰带',Component_NeedlesslyLargeRod:'无用大棒',Component_NegatronCloak:'负极斗篷',Component_RecurveBow:'反曲之弓',Component_SparringGloves:'拳套',Component_Spatula:'金铲铲',Component_TearOfTheGoddess:'女神之泪',
  Artifact_AegisOfDawn:'黎明之盾',Artifact_AegisOfDusk:'暮光之盾',Artifact_BlightingJewel:'枯萎宝石',Artifact_CappaJuice:'卡帕果汁',Artifact_Dawncore:'黎明核心',Artifact_DeathsDefiance:'蔑视死亡',Artifact_EternalPact:'永恒契约',Artifact_Fishbones:'鱼骨头',Artifact_ForbiddenIdol:'禁忌雕像',Artifact_GamblersBlade:'赌徒之刃',Artifact_GoldCollector:'金币收集者',Artifact_HellfireHatchet:'狱火短斧',Artifact_HorizonFocus:'视界专注',Artifact_Hullcrusher:'破舰者',Artifact_InfinityForce:'无尽之力',Artifact_LichBane:'巫妖之祸',Artifact_LightshieldCrest:'光盾徽章',Artifact_LudensTempest:'卢登的激荡',Artifact_Manazane:'魔蕴',Artifact_Mittens:'连指手套',Artifact_MogulsMail:'大亨之铠',Artifact_NavoriFlickerblade:'纳沃利闪刃',Artifact_RapidFireCannon:'疾射火炮',Artifact_SeekersArmguard:'探索者的护臂',Artifact_SilvermereDawn:'密银黎明',Artifact_StatikkShiv:'斯塔缇克电刃',Artifact_TheIndomitable:'不屈者',Artifact_TitanicHydra:'巨型九头蛇',Artifact_VoidGauntlet:'虚空护手',Artifact_WitsEnd:'智慧末刃',Artifact_ZhonyasParadox:'中娅悖论',Item_Artifact_TalismanOfAscension:'飞升护符'
}
export function itemLabel(key,info){
  const emblem=info.emblem_lookup?.[key+'_Emblem']
  if(emblem){
    const trait=translated(info.trait_lookup[emblem]?.name)
    return trait && trait+'纹章'
  }
  if(!key.startsWith('DA_')) return
  const base=key.slice(3).replace(/_?Radiant$/,'')
  if(Object.hasOwn(equipment,base)) return (key.endsWith('Radiant')?'光明·':'')+equipment[base]
}
