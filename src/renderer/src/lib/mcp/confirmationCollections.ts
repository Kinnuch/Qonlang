/** 写入确认框里的单数名词。确认前可直接调用，不依赖界面状态或工程中的自定义翻译。 */
const locales = ['zh', 'zh-hant', 'en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'] as const
type Names = [
  zh: string,
  hant: string,
  en: string,
  ja: string,
  ko: string,
  fr: string,
  es: string,
  ru: string,
  ar: string
]
const labels: Record<string, Names> = {
  record: [
    '记录',
    '記錄',
    'Record',
    'レコード',
    '레코드',
    'Enregistrement',
    'Registro',
    'Запись',
    'سجل'
  ],
  languages: ['语言', '語言', 'Language', '言語', '언어', 'Langue', 'Lengua', 'Язык', 'اللغة'],
  languageGroups: [
    '语言分组',
    '語言分組',
    'Language group',
    '言語グループ',
    '언어 그룹',
    'Groupe de langues',
    'Grupo de lenguas',
    'Группа языков',
    'مجموعة لغات'
  ],
  stages: [
    '历时阶段',
    '歷時階段',
    'Historical stage',
    '通時段階',
    '통시 단계',
    'Stade historique',
    'Etapa histórica',
    'Исторический этап',
    'مرحلة تاريخية'
  ],
  dialects: ['方言', '方言', 'Dialect', '方言', '방언', 'Dialecte', 'Dialecto', 'Диалект', 'لهجة'],
  phonemes: ['音位', '音位', 'Phoneme', '音素', '음소', 'Phonème', 'Fonema', 'Фонема', 'فونيم'],
  classes: [
    '音类',
    '音類',
    'Sound class',
    '音類',
    '음류',
    'Classe de sons',
    'Clase de sonidos',
    'Класс звуков',
    'فئة صوتية'
  ],
  features: [
    '语音特征',
    '語音特徵',
    'Sound feature',
    '音声素性',
    '음성 자질',
    'Trait phonétique',
    'Rasgo fonético',
    'Фонетический признак',
    'سمة صوتية'
  ],
  digraphs: [
    '多合字母',
    '多合字母',
    'Digraph',
    '二重字（多重字）',
    '다중 자모',
    'Digramme',
    'Dígrafo',
    'Диграф',
    'حرف مركّب'
  ],
  orthographies: [
    '正字法',
    '正字法',
    'Orthography',
    '正書法',
    '정서법',
    'Orthographe',
    'Ortografía',
    'Орфография',
    'الإملاء'
  ],
  tones: ['声调', '聲調', 'Tone', '声調', '성조', 'Ton', 'Tono', 'Тон', 'نغمة'],
  pitchPatterns: [
    '音高重音模式',
    '音高重音模式',
    'Pitch-accent pattern',
    '高低アクセント型',
    '고저 악센트 패턴',
    'Modèle d’accent tonal',
    'Patrón de acento tonal',
    'Модель тонального акцента',
    'نمط النبر النغمي'
  ],
  clusterSplits: [
    '辅音串切分',
    '子音串切分',
    'Consonant cluster split',
    '子音連続の分割',
    '자음군 분할',
    'Découpage du groupe consonantique',
    'División del grupo consonántico',
    'Разделение группы согласных',
    'تقسيم تجمع الصوامت'
  ],
  scripts: [
    '文字',
    '文字',
    'Script',
    '文字体系',
    '문자',
    'Écriture',
    'Escritura',
    'Письменность',
    'الكتابة'
  ],
  glyphs: ['字形', '字形', 'Glyph', '字形', '자형', 'Glyphe', 'Glifo', 'Глиф', 'الشكل الحرفي'],
  components: [
    '字形部件',
    '字形部件',
    'Glyph component',
    '字形の部品',
    '자형 구성 요소',
    'Composant de glyphe',
    'Componente de glifo',
    'Компонент глифа',
    'مكوّن الشكل الحرفي'
  ],
  glyphPresets: [
    '画板预设',
    '畫板預設',
    'Drawing board preset',
    '描画ボードのプリセット',
    '그리기 보드 프리셋',
    'Préréglage de la planche de dessin',
    'Preajuste del tablero de dibujo',
    'Шаблон чертёжной доски',
    'إعداد مسبق للوحة الرسم'
  ],
  ruleSets: [
    '音变规则集',
    '音變規則集',
    'Sound-change rule set',
    '音変化の規則集',
    '음운 변화 규칙 집합',
    'Jeu de règles phonétiques',
    'Conjunto de cambios fonéticos',
    'Набор звуковых правил',
    'مجموعة قواعد تغيير الأصوات'
  ],
  posList: [
    '词类',
    '詞類',
    'Part of speech',
    '品詞',
    '품사',
    'Classe de mots',
    'Clase de palabra',
    'Часть речи',
    'قسم الكلام'
  ],
  categories: [
    '语法维度',
    '語法維度',
    'Grammatical dimension',
    '文法範疇',
    '문법 차원',
    'Catégorie grammaticale',
    'Categoría gramatical',
    'Грамматическая категория',
    'مقولة نحوية'
  ],
  categoryValues: [
    '维度取值',
    '維度取值',
    'Dimension value',
    '文法範疇の値',
    '차원 값',
    'Valeur de catégorie',
    'Valor de categoría',
    'Значение категории',
    'قيمة المقولة'
  ],
  customFields: [
    '检视器模块',
    '檢視器模組',
    'Inspector module',
    'インスペクター項目',
    '인스펙터 모듈',
    'Module de l’inspecteur',
    'Módulo del inspector',
    'Модуль инспектора',
    'وحدة الفاحص'
  ],
  morphemeSlots: [
    '语素槽',
    '語素槽',
    'Morpheme slot',
    '形態素スロット',
    '형태소 슬롯',
    'Emplacement de morphème',
    'Espacio de morfema',
    'Слот морфемы',
    'خانة مورفيم'
  ],
  morphemes: [
    '语素',
    '語素',
    'Morpheme',
    '形態素',
    '형태소',
    'Morphème',
    'Morfema',
    'Морфема',
    'مورفيم'
  ],
  lexemes: [
    '词条',
    '詞條',
    'Entry',
    '語彙項目',
    '어휘 항목',
    'Entrée',
    'Entrada',
    'Словарная статья',
    'مدخل'
  ],
  senses: ['义项', '義項', 'Sense', '語義', '의항', 'Sens', 'Acepción', 'Значение', 'معنى'],
  images: [
    '配图',
    '配圖',
    'Image',
    '画像',
    '그림',
    'Illustration',
    'Imagen',
    'Иллюстрация',
    'صورة'
  ],
  paradigms: [
    '构形',
    '構形',
    'Paradigm',
    'パラダイム',
    '패러다임',
    'Paradigme',
    'Paradigma',
    'Парадигма',
    'النموذج التصريفي'
  ],
  variants: [
    '构形变体',
    '構形變體',
    'Paradigm variant',
    'パラダイムの異形',
    '패러다임 변이형',
    'Variante de paradigme',
    'Variante del paradigma',
    'Вариант парадигмы',
    'تنويعة النموذج التصريفي'
  ],
  sentences: [
    '例句',
    '例句',
    'Sentence',
    '例文',
    '예문',
    'Phrase',
    'Oración',
    'Предложение',
    'جملة'
  ],
  phrasebook: [
    '短语',
    '短語',
    'Phrase',
    'フレーズ',
    '구절',
    'Expression',
    'Frase',
    'Фраза',
    'عبارة'
  ],
  docs: ['文档', '文件', 'Document', '文書', '문서', 'Document', 'Documento', 'Документ', 'مستند'],
  folders: [
    '文件夹',
    '資料夾',
    'Folder',
    'フォルダー',
    '폴더',
    'Dossier',
    'Carpeta',
    'Папка',
    'مجلد'
  ],
  abbreviations: [
    '标注缩写',
    '標註縮寫',
    'Gloss abbreviation',
    'グロス略号',
    '글로스 약어',
    'Abréviation de glose',
    'Abreviatura de glosa',
    'Сокращение глоссы',
    'اختصار الشرح الصرفي'
  ],
  exportTemplates: [
    '导出模板',
    '匯出範本',
    'Export template',
    'エクスポートテンプレート',
    '내보내기 템플릿',
    'Modèle d’exportation',
    'Plantilla de exportación',
    'Шаблон экспорта',
    'قالب التصدير'
  ],
  meta: [
    '项目资料',
    '專案資料',
    'Project details',
    'プロジェクト情報',
    '프로젝트 정보',
    'Informations du projet',
    'Datos del proyecto',
    'Сведения о проекте',
    'بيانات المشروع'
  ],
  settings: [
    '项目设置',
    '專案設定',
    'Project settings',
    'プロジェクト設定',
    '프로젝트 설정',
    'Paramètres du projet',
    'Configuración del proyecto',
    'Настройки проекта',
    'إعدادات المشروع'
  ]
}

export function collectionLabel(key: string, locale: string): string {
  const tag = locale.toLowerCase().replaceAll('_', '-')
  const lang = /^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(tag) ? 'zh-hant' : tag.split('-')[0]
  const index = locales.findIndex((x) => x === lang)
  const names = Object.hasOwn(labels, key) ? labels[key] : labels.record
  return names[index === -1 ? 2 : index]
}
