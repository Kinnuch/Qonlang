/** 写入确认只解释白名单里的操作、字段和固定选项，不翻译用户输入的词形和正文。
 * 直接复用各语言的静态词典，保持与编辑页一致，也能脱离 Svelte 单独测试。
 */
import { SKIN_PRESETS } from '../skin/presets'
import zh from '../i18n/zh'
import zhHant from '../i18n/zh-Hant'
import en from '../i18n/en'
import ja from '../i18n/ja'
import ko from '../i18n/ko'
import fr from '../i18n/fr'
import es from '../i18n/es'
import ru from '../i18n/ru'
import ar from '../i18n/ar'

const dictionaries = { zh, 'zh-Hant': zhHant, en, ja, ko, fr, es, ru, ar }
const locales = Object.keys(dictionaries)
type Labels = Record<string, string>

// @ 后是界面原文键，其余按上面九种语言的顺序排列。
function label(table: Labels, key: string, locale: string): string | undefined {
  if (!Object.hasOwn(table, key)) return undefined
  const code = Object.hasOwn(dictionaries, locale)
    ? (locale as keyof typeof dictionaries)
    : /^zh-(TW|HK|MO|Hant)/i.test(locale)
      ? 'zh-Hant'
      : locale.startsWith('zh')
        ? 'zh'
        : 'en'
  const entry = table[key]
  if (!entry.startsWith('@')) return entry.split('|')[locales.indexOf(code)]
  let value: unknown = dictionaries[code]
  for (const part of entry.slice(1).split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return typeof value === 'string' && !/[{}]/u.test(value) ? value : undefined
}

const actions: Labels = {
  update_project_settings:
    '修改项目信息与设置|修改專案資訊與設定|Change project details and settings|プロジェクト情報と設定を変更|프로젝트 정보 및 설정 변경|Modifier les informations et les réglages du projet|Cambiar los datos y ajustes del proyecto|Изменить сведения и настройки проекта|تغيير معلومات المشروع وإعداداته',
  apply_pronunciations:
    '重新计算并保存发音|重新計算並儲存發音|Recalculate and save pronunciations|発音を再計算して保存|발음 다시 계산 및 저장|Recalculer et enregistrer les prononciations|Recalcular y guardar las pronunciaciones|Пересчитать и сохранить произношение|إعادة حساب النطق وحفظه',
  apply_evolution:
    '按音变在目标语言中生成词条|依音變在目標語言中產生詞條|Generate entries in the target language using sound changes|音変化を適用して対象言語に見出し語を生成|음운 변화를 적용해 대상 언어에 표제어 생성|Créer les entrées de la langue cible par évolution phonétique|Generar entradas en la lengua de destino mediante cambios fonéticos|Создать статьи в целевом языке по правилам звуковых изменений|توليد مداخل في اللغة الهدف وفق التغيرات الصوتية',
  apply_paradigm:
    '推导并保存屈折形|推導並儲存屈折形|Generate and save inflected forms|活用形を生成して保存|활용형 생성 및 저장|Générer et enregistrer les formes fléchies|Generar y guardar formas flexionadas|Сгенерировать и сохранить словоформы|توليد الصيغ التصريفية وحفظها',
  reanalyze_texts:
    '重新分析并保存所选文本|重新分析並儲存所選文字|Reanalyze and save selected texts|選択したテキストを再解析して保存|선택한 텍스트 재분석 및 저장|Réanalyser et enregistrer les textes sélectionnés|Volver a analizar y guardar los textos seleccionados|Повторно проанализировать и сохранить выбранные тексты|إعادة تحليل النصوص المحددة وحفظها',
  confirm_text_analysis:
    '更改分词分析的确认状态|變更分詞分析的確認狀態|Change the confirmation status of word analyses|分かち書きの解析結果の確認状態を変更|단어 분석 확인 상태 변경|Modifier l’état de validation des analyses de mots|Cambiar el estado de confirmación del análisis de palabras|Изменить статус подтверждения разбора слов|تغيير حالة تأكيد تحليل الكلمات',
  set_token_analysis:
    '修改指定词块的分析|修改指定詞塊的分析|Edit the analysis of a selected word|指定した語の解析を変更|지정한 단어의 분석 변경|Modifier l’analyse du mot choisi|Editar el análisis de la palabra indicada|Изменить разбор выбранного слова|تعديل تحليل الكلمة المحددة',
  set_entry_sources:
    '替换指定演化路径的来源|替換指定演化路徑的來源|Replace sources for one etymology|指定した語源経路の出所を置換|선택한 어원 경로의 출처 바꾸기|Remplacer les sources d’un parcours étymologique|Sustituir las fuentes de una ruta etimológica|Заменить источники выбранной этимологической цепочки|استبدال مصادر مسار اشتقاق محدد',
  set_entry_relation:
    '修改词条之间的关系|修改詞條之間的關係|Change the relationship between entries|見出し語間の関係を変更|표제어 간 관계 변경|Modifier la relation entre les entrées|Modificar la relación entre entradas|Изменить связь между статьями|تغيير العلاقة بين المداخل',
  set_sense_example:
    '修改义项与例句的关联|修改義項與例句的關聯|Change the link between a sense and an example|語義と用例の関連付けを変更|뜻과 예문의 연결 변경|Modifier le lien entre un sens et un exemple|Cambiar el vínculo entre una acepción y un ejemplo|Изменить связь значения с примером|تغيير الصلة بين المعنى والمثال',
  edit_document_range:
    '替换文档中的一段内容|替換文件中的一段內容|Replace part of a document|文書の一部を置換|문서의 일부 바꾸기|Remplacer un passage du document|Sustituir un fragmento del documento|Заменить фрагмент документа|استبدال جزء من المستند',
  insert_document_reference:
    '在文档中插入项目引用|在文件中插入專案引用|Insert a project reference in the document|文書にプロジェクト内の参照を挿入|문서에 프로젝트 참조 삽입|Insérer une référence au projet dans le document|Insertar una referencia al proyecto en el documento|Вставить в документ ссылку на данные проекта|إدراج مرجع للمشروع في المستند',
  insert_document_anchor:
    '在文档中插入书签或链接|在文件中插入書籤或連結|Insert a bookmark or link in the document|文書にブックマークまたはリンクを挿入|문서에 책갈피 또는 링크 삽입|Insérer un signet ou un lien dans le document|Insertar un marcador o enlace en el documento|Вставить закладку или ссылку в документ|إدراج إشارة مرجعية أو رابط في المستند',
  edit_document_note:
    '更改文档中的脚注或旁注|變更文件中的註腳或旁註|Change a footnote or side note|文書の脚注または傍注を変更|문서 각주 또는 방주 변경|Modifier une note de bas de page ou de marge|Modificar una nota al pie o al margen|Изменить сноску или заметку на полях|تغيير حاشية سفلية أو ملاحظة جانبية',
  import_data:
    '导入已预览的数据|匯入已預覽的資料|Import the previewed data|プレビューしたデータを取り込む|미리 본 데이터 가져오기|Importer les données prévisualisées|Importar los datos de la vista previa|Импортировать просмотренные данные|استيراد البيانات التي تمت معاينتها',
  manage_directory:
    '复制或移动项目中的文件夹和记录|複製或移動專案中的資料夾和記錄|Copy or move project folders and records|プロジェクト内のフォルダーや項目をコピーまたは移動|프로젝트 폴더와 항목 복사 또는 이동|Copier ou déplacer des dossiers et des éléments du projet|Copiar o mover carpetas y registros del proyecto|Копировать или переместить папки и записи проекта|نسخ مجلدات المشروع وسجلاته أو نقلها',
  list_recent_projects:
    '查看最近打开的项目列表|查看最近開啟的專案清單|View recently opened projects|最近開いたプロジェクトを表示|최근에 연 프로젝트 보기|Afficher les projets récents|Ver los proyectos recientes|Показать недавние проекты|عرض المشاريع المفتوحة مؤخرًا',
  open_project:
    '打开项目|開啟專案|Open a project|プロジェクトを開く|프로젝트 열기|Ouvrir un projet|Abrir un proyecto|Открыть проект|فتح مشروع',
  create_project:
    '新建项目|新增專案|Create a project|プロジェクトを新規作成|프로젝트 만들기|Créer un projet|Crear un proyecto|Создать проект|إنشاء مشروع',
  save_project:
    '保存当前项目|儲存目前的專案|Save the current project|現在のプロジェクトを保存|현재 프로젝트 저장|Enregistrer le projet actuel|Guardar el proyecto actual|Сохранить текущий проект|حفظ المشروع الحالي',
  close_project:
    '关闭当前项目|關閉目前的專案|Close the current project|現在のプロジェクトを閉じる|현재 프로젝트 닫기|Fermer le projet actuel|Cerrar el proyecto actual|Закрыть текущий проект|إغلاق المشروع الحالي',
  snapshot_project:
    '保存项目的崩溃恢复副本|儲存專案的當機復原副本|Save a recovery copy of the project|復旧用のプロジェクトのコピーを保存|프로젝트 복구용 사본 저장|Enregistrer une copie de récupération du projet|Guardar una copia de recuperación del proyecto|Сохранить копию проекта для восстановления|حفظ نسخة لاستعادة المشروع',
  undo: '撤销上一次项目编辑|復原上一次專案編輯|Undo the last project edit|直前のプロジェクト編集を取り消す|마지막 프로젝트 편집 취소|Annuler la dernière modification du projet|Deshacer la última edición del proyecto|Отменить последнее изменение проекта|التراجع عن آخر تعديل للمشروع',
  redo: '重做刚刚撤销的编辑|重做剛剛復原的編輯|Redo the last undone edit|取り消した編集をやり直す|취소한 편집 다시 실행|Rétablir la dernière modification annulée|Rehacer la última edición deshecha|Повторить отменённое изменение|إعادة التعديل الذي تم التراجع عنه',
  navigate:
    '切换页面或定位项目内容|切換頁面或定位專案內容|Switch views or find a project item|ページを切り替えるか項目に移動|화면 전환 또는 프로젝트 항목 찾기|Changer de vue ou retrouver un élément du projet|Cambiar de vista o localizar un elemento del proyecto|Перейти к разделу или записи проекта|تبديل الصفحة أو الانتقال إلى عنصر في المشروع',
  update_preferences:
    '修改本机的界面与显示偏好|修改本機的介面與顯示偏好|Change local interface and display preferences|この端末の画面と表示設定を変更|이 기기의 화면 및 표시 설정 변경|Modifier les préférences locales d’interface et d’affichage|Cambiar las preferencias locales de interfaz y visualización|Изменить настройки интерфейса и отображения на этом устройстве|تغيير تفضيلات الواجهة والعرض على هذا الجهاز',
  update_study_settings:
    '修改学习包设置|修改學習包設定|Change study pack settings|学習パックの設定を変更|학습 패키지 설정 변경|Modifier les réglages du pack d’apprentissage|Modificar los ajustes del paquete de estudio|Изменить настройки учебного пакета|تغيير إعدادات حزمة التعلّم',
  export_project:
    '导出项目或文档|匯出專案或文件|Export a project or document|プロジェクトまたは文書を書き出す|프로젝트 또는 문서 내보내기|Exporter un projet ou un document|Exportar un proyecto o documento|Экспортировать проект или документ|تصدير مشروع أو مستند'
}

export function actionLabel(tool: string, locale: string): string | undefined {
  return label(actions, tool, locale)
}

const fields: Labels = {
  generatedFrom:
    '自动生成的来源|自動產生的來源|Generated source|自動生成した変換元|자동 생성한 원본|Source générée|Origen generado|Исходная форма по умолчанию|المصدر المولّد',
  generatedTo:
    '自动生成的结果|自動產生的結果|Generated result|自動生成した変換先|자동 생성 결과|Résultat généré|Resultado generado|Созданный результат|النتيجة المولّدة',
  editedSource:
    '修改前的来源|修改前的來源|Original source|変更前の変換元|수정 전 원본|Source initiale|Origen anterior|Исходное значение|المصدر قبل التعديل',
  letter: '调符|調符|Tone letter|声調記号|성조 기호|Signe tonal|Signo tonal|Знак тона|علامة النغمة',
  importedKerning:
    '导入的字偶距|匯入的字偶距|Imported kerning|読み込んだカーニング|가져온 커닝|Crénage importé|Interletrado importado|Импортированный кернинг|تباعد الأزواج المستورد',
  projectKerningLookups:
    '项目字偶距规则|專案字偶距規則|Project kerning rules|プロジェクトのカーニング規則|프로젝트 커닝 규칙|Règles de crénage du projet|Reglas de interletrado del proyecto|Правила кернинга проекта|قواعد تباعد الأزواج في المشروع',
  importedFrom: '@lexicon.sources',
  fontSource:
    '来源字体|來源字型|Source font|元のフォント|원본 글꼴|Police source|Fuente de origen|Исходный шрифт|الخط المصدر',
  fingerprint:
    '来源标识|來源識別碼|Source identifier|元データの識別子|원본 식별자|Identifiant de la source|Identificador de origen|Код источника|معرّف المصدر',
  glyphIndex:
    '字形序号|字形序號|Glyph number|字形番号|글리프 번호|Numéro du glyphe|Número del glifo|Номер глифа|رقم الشكل الكتابي',
  codepoints:
    '字符编码|字元編碼|Character codes|文字コード|문자 코드|Codes des caractères|Códigos de caracteres|Коды символов|رموز الحروف',
  legacyIds:
    '旧编号|舊編號|Previous identifiers|旧識別番号|이전 번호|Anciens identifiants|Identificadores anteriores|Прежние номера|المعرّفات القديمة',
  x: '横坐标|橫座標|Horizontal coordinate|横座標|가로 좌표|Coordonnée horizontale|Coordenada horizontal|Координата по горизонтали|الإحداثي الأفقي',
  y: '纵坐标|縱座標|Vertical coordinate|縦座標|세로 좌표|Coordonnée verticale|Coordenada vertical|Координата по вертикали|الإحداثي الرأسي',
  points:
    '笔画坐标|筆畫座標|Stroke coordinates|筆画の座標|획 좌표|Coordonnées du trait|Coordenadas del trazo|Координаты штриха|إحداثيات الضربة',
  cmds: '轮廓路径|輪廓路徑|Outline path|輪郭のパス|윤곽선 경로|Tracé du contour|Trazado del contorno|Путь контура|مسار المحيط',
  point:
    '锚点|錨點|Anchor point|アンカーポイント|기준점|Point d’ancrage|Punto de anclaje|Опорная точка|نقطة الارتكاز',
  in: '入控制点|入控制點|Incoming control point|入側の制御点|들어오는 제어점|Point de contrôle entrant|Punto de control de entrada|Входная контрольная точка|نقطة التحكم الواردة',
  out: '出控制点|出控制點|Outgoing control point|出側の制御点|나가는 제어점|Point de contrôle sortant|Punto de control de salida|Выходная контрольная точка|نقطة التحكم الصادرة',
  symbolRules: '@script.packing.symbols',
  stageLanguageStages:
    '音变对应的历时阶段|音變對應的歷時階段|Historical stages for sound changes|音変化に対応する時代区分|음운 변화에 해당하는 시대|Étapes historiques des changements phonétiques|Etapas históricas de los cambios fonéticos|Периоды звуковых изменений|المراحل التاريخية للتغيّرات الصوتية',
  paradigmOrder:
    '构形显示顺序|構形顯示順序|Paradigm order|活用表の表示順|활용표 표시 순서|Ordre des paradigmes|Orden de los paradigmas|Порядок парадигм|ترتيب جداول التصريف',
  hiddenFormSlots:
    '隐藏的屈折形|隱藏的屈折形|Hidden inflected forms|非表示の活用形|숨긴 활용형|Formes fléchies masquées|Formas flexionadas ocultas|Скрытые словоформы|الصيغ التصريفية المخفية',
  hiddenPronunciationIds:
    '隐藏的发音|隱藏的發音|Hidden pronunciations|非表示の発音|숨긴 발음|Prononciations masquées|Pronunciaciones ocultas|Скрытые варианты произношения|أشكال النطق المخفية',
  retainedFrom:
    '保留自|保留自|Kept from|保持元|보존한 출처|Conservé depuis|Conservado de|Сохранено из|محفوظ من',
  boundPosOrder:
    '绑定词类的显示顺序|綁定詞類的顯示順序|Order of linked parts of speech|関連付けた品詞の表示順|연결된 품사 표시 순서|Ordre des classes grammaticales liées|Orden de las clases de palabras vinculadas|Порядок связанных частей речи|ترتيب أقسام الكلام المرتبطة',
  slotsLocked:
    '锁定槽位|鎖定槽位|Lock slots|スロットを固定|슬롯 잠금|Verrouiller les cases|Bloquear las casillas|Закрепить ячейки|تثبيت الخانات',
  lockedSlots:
    '已锁定的槽位|已鎖定的槽位|Locked slots|固定済みスロット|잠긴 슬롯|Cases verrouillées|Casillas bloqueadas|Закреплённые ячейки|الخانات المثبّتة',
  appliesToAll:
    '作用于所有词|套用至所有詞|Apply to all words|すべての語に適用|모든 단어에 적용|Appliquer à tous les mots|Aplicar a todas las palabras|Применять ко всем словам|تطبيق على جميع الكلمات',
  pluginGeneratorId:
    '插件生成器|外掛程式產生器|Plugin generator|プラグインの生成器|플러그인 생성기|Générateur du module|Generador del complemento|Генератор плагина|مولّد الإضافة',
  hiddenScriptIds:
    '隐藏的文字|隱藏的文字|Hidden scripts|非表示の文字体系|숨긴 문자 체계|Écritures masquées|Escrituras ocultas|Скрытые системы письма|أنظمة الكتابة المخفية',
  lookupSurface:
    '查词所用的拼写|查詞所用的拼寫|Spelling for lookup|検索用の綴り|검색에 쓰는 철자|Graphie utilisée pour la recherche|Ortografía usada en la búsqueda|Написание для поиска|الهجاء المستخدم للبحث',
  guess:
    '推测方式|推測方式|How the analysis was inferred|推定方法|추정 방법|Méthode d’inférence|Método de inferencia|Способ подбора|طريقة الاستدلال',
  importGroup:
    '导入批次|匯入批次|Import batch|取り込みグループ|가져오기 묶음|Lot d’importation|Lote de importación|Пакет импорта|دفعة الاستيراد',
  sample:
    '预览样例|預覽範例|Preview sample|プレビュー例|미리보기 예시|Exemple d’aperçu|Ejemplo de vista previa|Пример для просмотра|مثال للمعاينة',
  created:
    '新增数量|新增數量|Items to add|追加件数|추가할 항목 수|Éléments à ajouter|Elementos que se añadirán|Будет добавлено|عدد العناصر المضافة',
  updated:
    '更新数量|更新數量|Items to update|更新件数|갱신할 항목 수|Éléments à modifier|Elementos que se actualizarán|Будет обновлено|عدد العناصر المحدّثة',
  skipped:
    '跳过数量|略過數量|Items to skip|スキップ件数|건너뛸 항목 수|Éléments à ignorer|Elementos que se omitirán|Будет пропущено|عدد العناصر المتخطاة',
  lemma: '@lexicon.lemma',
  definition: '@lexicon.definition',
  languageId: '@docs.language',
  pos: '@lexicon.pos',
  tags: '@common.tags',
  notes: '@common.notes',
  text: '@corpus.text',
  translation: '@corpus.translation',
  source: '@corpus.source',
  meta: '@settings.groups.info',
  settings: '@nav.settings',
  action: '@evolve.colAction',
  lexemeIds: '@languages.stats.lexemes',
  ruleSetId: '@settings.clearKinds.ruleSets',
  fromStage: '@evolve.startAt',
  toStage: '@evolve.stopAt',
  sourceLanguageId: '@evolve.source',
  targetLanguageId: '@evolve.target',
  sourceIds: '@languages.stats.root',
  input: '@evolve.input',
  stemName: '@lexicon.stemName',
  copySenses: '@evolve.copySenses',
  updateExisting: '@evolve.updateExisting',
  createOnCollision: '@evolve.createOnCollision',
  paradigmId: '@docs.kinds.paradigm',
  kind: '@lexicon.etyType',
  confirmed: '@corpus.confirmed',
  expectedSurface: '@scriptSource.original',
  lexemeId: '@docs.kinds.lexeme',
  senseId: '@lexicon.senses',
  morphemeId: '@docs.kinds.morpheme',
  slot: '@lexicon.slot',
  morphs: '@corpus.assignSplit',
  form: '@morphemes.form',
  gloss: '@morphemes.gloss',
  sources: '@lexicon.protoForm',
  formKey: '@lexicon.forms',
  language: '@docs.kinds.language',
  meaning: '@morphemes.meaning',
  type: '@sharedFolders.type',
  targetId: '@soundChanges.target',
  sentenceId: '@sharedFolders.kinds.sentence',
  docId: '@sharedFolders.kinds.doc',
  expectedText: '@io.fields.text',
  replacement: '@soundChanges.replacement',
  position: '@glyphEditor.guidePosition',
  word: '@lexicon.lemma',
  key: '@docs.navigation.name',
  targetDocId: '@docs.navigation.destination',
  label: '@docs.tools.linkText',
  target: '@soundChanges.target',
  name: '@common.name',
  proto: '@languages.protoLanguage',
  saveAs: '@common.saveAs',
  search: '@common.search',
  inspector: '@nav.inspector',
  back: '@common.back',
  theme: '@settings.theme',
  locale: '@settings.uiLanguage',
  skinPreset: '@nav.skin',
  defaultDocFormat: '@docs.defaultFormat',
  defaultFolderView: '@sharedFolders.view',
  documentSelectionLookup: '@settings.documentSelectionLookup',
  examplesPerEntry: '@settings.examplesPerEntry',
  corpusTextScale: '@corpus.textSize',
  showHistory: '@settings.showHistory',
  registerDisplay: '@settings.registerDisplay',
  cardOrder: '@skin.cardOrder',
  documentToolbar: '@docs.tools.layout',
  order: '@lexicon.sort',
  hidden: '@studyExport.tabs.hidden',
  author: '@settings.author',
  title: '@docs.pageTitle',
  intro: '@studyExport.cover.intro',
  lessons: '@studyExport.tabs.lessons',
  sentenceIds: '@sharedFolders.kinds.sentence',
  phraseIds: '@sharedFolders.kinds.phrase',
  levels: '@studyExport.tabs.levels',
  docIds: '@sharedFolders.kinds.doc',
  display: '@lexicon.modeView',
  orthographyId: '@languages.orthographies',
  scriptId: '@nav.script',
  showIpa: '@studyExport.display.ipa',
  format: '格式|格式|Format|形式|형식|Format|Formato|Формат|التنسيق',
  languages: '@nav.languages',
  ruleSets: '@settings.clearKinds.ruleSets',
  categories: '@taxonomy.categories',
  posList: '@taxonomy.pos',
  morphemes: '@nav.morphemes',
  morphemeSlots: '@morphemeSlots.title',
  lexemes: '@languages.stats.lexemes',
  paradigms: '@nav.paradigms',
  sentences: '@sharedFolders.kinds.sentence',
  corpusFolders: '@corpus.folders.title',
  phrasebook: '@sharedFolders.kinds.phrase',
  abbreviations: '@corpus.modes.abbreviations',
  docs: '@sharedFolders.kinds.doc',
  folders: '@sharedFolders.folder',
  docFolders: '@uiTranslate.groups.docFolders',
  customFields: '@taxonomy.customFields',
  glyphEditor: '@script.drawGlyph',
  description: '@settings.description',
  createdAt: '@sharedFolders.createdAt',
  updatedAt: '@lexicon.colUpdated',
  template: '@morphemes.types.pattern',
  appVersion: '@settings.version',
  analysisAffixPriority: '@analysisBudget.affixPriority',
  abbr: '@common.abbr',
  color: '@common.color',
  parentId: '@sharedFolders.parent',
  groupId: '@languages.group',
  stages: '@languages.stages',
  phonemes: '@phonology.tabs.phonemes',
  classes: '@soundDefinitionScope.globalHeading',
  features: '@soundDefinitionScope.featureKind',
  digraphs: '@soundChanges.digraphs',
  orthographies: '@languages.orthographies',
  syllable: '@phonology.syllable',
  prosody: '@phonology.prosody',
  phonotactics: '@phonology.phonotactics',
  alphabet: '@languages.alphabet',
  matchIgnore: '@languages.matchIgnore',
  dialects: '@languages.dialects',
  scripts: '@nav.script',
  symbol: '@phonology.symbol',
  customName: '@phonology.customName',
  graphemes: '@phonology.graphemes',
  members: '@soundChanges.classMembers',
  featureQuery: '@phonology.features',
  sign: '@chars.tabs.symbols',
  from: '@soundChanges.digraphFrom',
  to: '@soundChanges.digraphTo',
  font: '@docs.tools.font',
  direction: '@script.direction',
  rulesToIpa: '@phonology.toIpa',
  rulesFromIpa: '@phonology.fromIpa',
  caseInsensitive: '@phonology.caseInsensitive',
  phonemeRules: '@phonology.spellingRules',
  toIpa: '@phonology.toIpa',
  fromIpa: '@phonology.fromIpa',
  isPrimary: '@phonology.primary',
  phonemeId: '@phonology.tabs.phonemes',
  variant: '@io.fields.variants',
  enabled: '@toneFlow.active',
  edited: '@phonology.spellingEdited',
  strategy: '@phonology.strategy',
  useOnsetWhitelist: '@phonology.templateOnsets',
  useCodaWhitelist: '@syllableClusters.codas',
  toneSystem: '@toneFlow.title',
  pitchDisplay: '@toneFlow.display',
  stressSymbols: '@prosodyNotation.title',
  pitchPatterns: '@pitchAccent.title',
  defaultPitchPatternId: '@pitchAccent.default',
  moraicCodas: '@pitchAccent.moraCodas',
  stressPosition: '@phonology.stressPosition',
  stressRule: '@phonology.stress.custom',
  tones: '@chars.tabs.tones',
  readWrittenTones: '@toneFlow.phases.written',
  unit: '@pitchAccent.unit',
  patterns: '@toneFlow.patterns',
  defaultPatternId: '@toneFlow.defaultPattern',
  defaultToneId: '@toneFlow.defaultFill',
  defaultLevel: '@toneFlow.phases.default',
  constraints: '@toneFlow.phases.constraint',
  arrow: '@toneFlow.arrows',
  variants: '@io.fields.variants',
  at: '@toneFlow.position',
  minUnits: '@toneFlow.minUnits',
  maxUnits: '@toneFlow.maxUnits',
  before: '@toneFlow.before',
  repeat: '@toneFlow.repeat',
  nucleus: '@toneFlow.nucleus',
  positions: '@toneFlow.arrowPositions',
  outputToneId: '@toneFlow.output',
  simultaneous: '@soundChanges.simultaneousShort',
  count: '@sharedFolders.count',
  side: '@glyphEditor.guidePosition',
  primary: '@prosodyNotation.primary',
  secondary: '@prosodyNotation.secondary',
  additional: '@chars.others',
  contours: '@pitchAccent.contour',
  fallAt: '@pitchAccent.fallAt',
  digits: '@script.categories.number',
  notation: '@phonology.testAs',
  spelling: '@phonology.testSpelling',
  onsets: '@phonology.onsets',
  nuclei: '@phonology.nuclei',
  codas: '@phonology.codas',
  illegal: '@phonology.illegal',
  weights: '@phonology.weights',
  minSyllables: '@phonology.minSyl',
  maxSyllables: '@phonology.maxSyl',
  letterSpacing: '@script.letterSpacing',
  kerningPairs: '@script.pairKerning',
  kerningGroups: '@script.kerningGroup',
  family: '@script.fontFamily',
  glyphs: '@script.tabs.glyphs',
  components: '@taxonomy.components',
  packing: '@script.packing.enabled',
  vertical: '@script.vertical',
  parens: '@script.parensHint',
  folderIds: '@sharedFolders.folder',
  excludedFolderIds: '@soundChanges.exception',
  left: '@script.pairFirst',
  right: '@script.pairSecond',
  leftGroup: '@script.asFirstGlyph',
  rightGroup: '@script.asSecondGlyph',
  adjustment: '@script.pairAmount',
  char: '@script.char',
  value: '@scriptSource.reading',
  category: '@io.fields.category',
  mark: '@chars.tabs.diacritics',
  first: '@script.asFirstGlyph',
  second: '@script.asSecondGlyph',
  drawing: '@script.drawGlyph',
  strokes: '@glyphPad.inkLayer',
  width: '@glyphPad.w',
  nodes: '@glyphPad.node',
  smooth: '@glyphEditor.smoothNode',
  advance: '@glyphPad.advance',
  pattern: '@morphemes.types.pattern',
  output: '@soundChanges.output',
  leftToRight: '@phonology.dir.ltr',
  killer: '@script.packing.killer',
  dummyVowel: '@script.packing.dummyVowel',
  letters: '@script.categories.letter',
  vowels: '@soundChanges.lookupVowels',
  stageLanguages: '@soundChanges.stageBindings',
  testWords: '@soundChanges.chainTestWords',
  values: '@taxonomy.values',
  posIds: '@taxonomy.catPos',
  extraParadigmIds: '@lexicon.paradigmsOther',
  defaultParadigmIds: '@paradigmTools.default',
  stemSlots: '@taxonomy.stemSlots',
  tone: '@chars.tabs.tones',
  stageId: '@languages.stages',
  form2: '@morphemes.form2',
  allomorphs: '@morphemes.allomorphs',
  etymology: '@lexicon.etymology',
  alternativeEtymologies: '@evolutionPaths.paths',
  senseIds: '@lexicon.senses',
  pathIndex: '@evolutionPaths.paths',
  stress: '@phonology.prosodyTypes.stress',
  matchBy: '@morphemes.environmentMatch',
  environment: '@soundChanges.contexts',
  valueMatch: '@morphemes.alloMatch',
  protoForm: '@lexicon.protoForm',
  stage: '@soundChanges.stage',
  affects: '@stressSettings.affects',
  passPos: '@stressSettings.passPos',
  passSpecial: '@stressSettings.passSpecial',
  posId: '@lexicon.pos',
  wordTone: '@toneFlow.wordTone',
  pitchAccent: '@phonology.prosodyTypes.pitch',
  paradigmVariantId: '@io.fields.variants',
  extraParadigms: '@lexicon.paradigmsOther',
  variantId: '@io.fields.variants',
  extraPosIds: '@stressRule.pos',
  dialectIds: '@languages.dialects',
  senses: '@lexicon.senses',
  stems: '@lexicon.stems',
  morphemeBindings: '@morphemeSlots.title',
  forms: '@lexicon.forms',
  pronunciations: '@io.fields.pron',
  scriptForms: '@script.override',
  scriptFormInflections: '@script.inflectionGlyph',
  images: '@settings.clearKinds.images',
  relations: '@lexicon.relations',
  custom: '@taxonomy.customFields',
  favorite: '收藏|收藏|Favorite|お気に入り|즐겨찾기|Favori|Favorito|Избранное|المفضلة',
  disabled: '@paradigms.slotOff',
  patternId: '@toneFlow.patterns',
  units: '@toneFlow.unitAssignments',
  slotKey: '@lexicon.slot',
  registers: '@lexicon.register',
  examples: '@sharedFolders.kinds.sentence',
  scriptPrefixes: '@script.slotPrefix',
  surface: '@io.fields.text',
  derived: '@lexicon.formsDerived',
  override: '@lexicon.formsOverride',
  trace: '@soundChanges.trace',
  irregular: '@lexicon.irregular',
  caption: '@images.caption',
  baseVariantName: '@paradigms.variantBase',
  dimensionIds: '@taxonomy.categories',
  disabledSlots: '@paradigms.slotOff',
  generators: '@paradigms.generator',
  inheritsFrom: '@paradigms.inheritsFrom',
  appliesToLanguageId: '@paradigms.appliesToLanguage',
  stem: '@lexicon.stems',
  steps: '@toneFlow.stage',
  base: '@phonology.primary',
  pron: '@io.fields.pron',
  prefix: '@morphemes.types.prefix',
  suffix: '@morphemes.types.suffix',
  infix: '@morphemes.types.infix',
  infixAt: '@glyphEditor.guidePosition',
  pre: '@paradigms.adjustPre',
  post: '@paradigms.adjustPost',
  scope: '@graph.scope',
  length: '@paradigms.length',
  morphemeSlot: '@morphemeSlots.title',
  slotBefore: '@morphemeSlots.before',
  slotAfter: '@morphemeSlots.after',
  text2: '@morphemes.form2',
  on: '@toneFlow.active',
  folderId: '@sharedFolders.folder',
  sourceOrthographyId: '@sourceOrtho.label',
  orthoTexts: '@corpus.orthoTexts',
  extraLines: '@corpus.extraLines',
  relation: '@newLexeme.relation',
  analyses: '@corpus.candidates',
  chosen: '@glyphPad.select',
  part: '@corpus.assignSplit',
  n: '@sharedFolders.count',
  note: '@common.notes',
  css: '@docs.pageCss',
  languageIds: '@taxonomy.customLanguages',
  aliases: '@taxonomy.customAliases',
  documentFonts: '@taxonomy.customScript',
  readingLineHeight: '@settings.readingLineHeight',
  folderView: '@sharedFolders.view',
  folderMetadata: '@sharedFolders.details',
  paradigmsFollowLanguage: '@settings.paradigmsFollowLanguage',
  defaultLanguageId: '@settings.defaultLanguage',
  glossLanguages: '@settings.glossLanguages',
  glossInputs: '@settings.glossInputs',
  senseNumberSuffix: '@settings.senseNumberSuffix',
  definitionDisplay: '@displayLanguages.definition',
  translationDisplay: '@displayLanguages.translation',
  morphemeBoundaries: '@settings.morphemeBoundaries',
  tokenizer: '@settings.tokenizer',
  tokenizerPattern: '@settings.tokenizerPattern',
  tokenizerLetters: '@settings.tokenizerLetters',
  scriptShowSpaces: '@settings.scriptShowSpaces',
  abbreviationStyle: '@common.abbr',
  dataFont: '@settings.dataFont',
  lexiconColumns: '@lexicon.columns',
  imageSize: '@settings.imageSize',
  height: '@glyphPad.h',
  complexSlots: '@settings.complexSlots',
  markSymbol: '@settings.markSymbol',
  bold: '@glyphPad.bold',
  italic: '@docs.tools.italic',
  level: '@languages.groupLevel',
  protoLanguageId: '@languages.protoLanguage',
  presets: '@glyphEditor.presets',
  defaultPresetId: '@glyphEditor.presets',
  showGrid: '@glyphEditor.showGrid',
  snap: '@glyphEditor.snap',
  step: '@glyphEditor.step',
  originX: '@glyphEditor.originX',
  originY: '@glyphEditor.originY',
  showGuides: '@glyphEditor.showGuides',
  guides: '@glyphEditor.gridGuides',
  axis: '@glyphEditor.guideAxis',
  audio: '@studyExport.tabs.audio',
  recording: '@voiceSupport.recording',
  highlightDuplicates: '@settings.highlightDuplicates',
  showHelpDots: '@settings.showHelpDots',
  examplesShowScript: '@settings.examplesShowScript',
  showDerivedMark: '@settings.showDerivedMark',
  savedSymbols: '@chars.tabs.saved',
  defaultFolderMetadata: '@sharedFolders.details',
  clusterSplits: '@syllableClusters.title',
  cluster: '@syllableClusters.sequence',
  trigger: '@toneConstraints.trigger',
  when: '@toneConstraints.trigger',
  folderScope: '@scriptScope.title',
  items:
    '所选文件夹和记录|所選資料夾和記錄|Selected folders and records|選択したフォルダーと項目|선택한 폴더 및 항목|Dossiers et éléments sélectionnés|Carpetas y registros seleccionados|Выбранные папки и записи|المجلدات والسجلات المحددة',
  targetFolderId:
    '目标文件夹|目標資料夾|Destination folder|移動先フォルダー|대상 폴더|Dossier de destination|Carpeta de destino|Папка назначения|المجلد الوجهة',
  exports: '@common.export',
  rule: '音变规则|音變規則|Sound change rule|音変化規則|음운 변화 규칙|Règle phonétique|Regla de cambio fonético|Правило звуковых изменений|قاعدة التغير الصوتي',
  rules: '规则|規則|Rules|規則|규칙|Règles|Reglas|Правила|القواعد',
  guideTourAlways:
    '总是显示使用引导|總是顯示使用導覽|Always show the guided tour|使い方ガイドを常に表示|항상 사용 안내 표시|Toujours afficher la visite guidée|Mostrar siempre la guía inicial|Всегда показывать вводный обзор|عرض جولة التعريف دائمًا',
  groups: '分组|群組|Groups|グループ|그룹|Groupes|Grupos|Группы|المجموعات',
  lexiconTagColors:
    '词库标签颜色|詞庫標籤顏色|Lexicon tag colors|辞書タグの色|사전 태그 색상|Couleurs des étiquettes du lexique|Colores de las etiquetas del léxico|Цвета меток словаря|ألوان وسوم المعجم',
  morphemeTypeColors:
    '语素类型颜色|語素類型顏色|Morpheme type colors|形態素の種類別の色|형태소 유형 색상|Couleurs des types de morphèmes|Colores de los tipos de morfema|Цвета типов морфем|ألوان أنواع المورفيمات',
  readOnly: '@readonly.badge',
  languageGroups: '@languages.lineage',
  field: '@evolve.input',
  special: '@stressSettings.passSpecial',
  after: '@toneFlow.after',
  exportTemplates:
    '导出模板|匯出範本|Export templates|書き出しテンプレート|내보내기 서식|Modèles d’export|Plantillas de exportación|Шаблоны экспорта|قوالب التصدير',

  tabGroups: '分组|群組|Groups|グループ|그룹|Groupes|Grupos|Группы|المجموعات',
  schemaVersion: '@settings.version',
  raw: '@docs.sourceEditor',
  generatedBy: '@paradigms.generator',

  selected: '@glyphPad.select',
  i: '@toneFlow.position',
  baseVowels: '@script.packing.baseVowels',
  letterMap: '@script.packing.letterMap',
  marked: '@script.packing.marked',
  lengths: '@script.packing.lengths',
  noninitialLetterMap: '@script.packing.noninitialLetterMap',
  preclusterVowels: '@script.packing.preclusterVowels',
  clusterReadings: '@script.packing.clusterReadings',
  borrowSyllableVowel: '@script.packing.borrowSyllableVowel',
  id: '记录编号|記錄編號|Record number|項目番号|항목 번호|Numéro de fiche|Número de registro|Номер записи|رقم السجل',
  ids: '所选记录|所選記錄|Selected records|選択した項目|선택한 항목|Éléments sélectionnés|Registros seleccionados|Выбранные записи|السجلات المحددة',
  unset:
    '要清除的内容|要清除的內容|Fields to clear|消去する項目|지울 항목|Champs à vider|Campos que se borrarán|Поля для очистки|الحقول المراد إفراغها',
  replaceFields:
    '要整体替换的内容|要整體取代的內容|Fields to replace in full|全体を置き換える項目|전체 교체할 항목|Champs à remplacer intégralement|Campos que se sustituirán por completo|Поля для полной замены|الحقول المراد استبدالها بالكامل',
  projectId: '项目|專案|Project|プロジェクト|프로젝트|Projet|Proyecto|Проект|المشروع',
  revision:
    '核对的版本|核對的版本|Version to check|照合する版|확인할 버전|Version à vérifier|Versión que se comprobará|Проверяемая версия|الإصدار المطلوب التحقق منه',
  operations:
    '拟进行的修改|預計進行的修改|Proposed changes|変更内容|변경 예정 사항|Modifications proposées|Cambios propuestos|Предлагаемые изменения|التغييرات المقترحة',
  collection:
    '记录类别|記錄類別|Record category|項目の種類|항목 유형|Catégorie de fiche|Categoría de registro|Вид записи|فئة السجل',
  $ref: '引用本批新增记录|參照本批新增記錄|Reference to a new item in this batch|今回追加する項目への参照|이번에 추가할 항목 참조|Renvoi à un nouvel élément de ce lot|Referencia a un nuevo elemento de este lote|Ссылка на новую запись в этой группе|مرجع لسجل جديد ضمن هذه الدفعة',
  ownerId:
    '所属项目或记录|所屬專案或記錄|Parent project or record|所属プロジェクトまたは親項目|소속 프로젝트 또는 상위 항목|Projet ou fiche de rattachement|Proyecto o registro principal|Проект или родительская запись|المشروع أو السجل الأصل',
  data: '记录内容|記錄內容|Record details|項目の内容|항목 내용|Contenu de la fiche|Contenido del registro|Содержание записи|محتوى السجل',
  onReferences:
    '有关联时如何处理|有關聯時如何處理|If the record is referenced|参照がある場合の処理|참조된 경우 처리 방법|Si la fiche est référencée|Si hay referencias al registro|При наличии связанных записей|عند وجود مراجع للسجل',
  index:
    '列表位置|清單位置|List position|リスト内の位置|목록 위치|Position dans la liste|Posición en la lista|Позиция в списке|الموضع في القائمة',
  as: '本批使用的简称|本批使用的簡稱|Name used in this batch|今回使う略称|이번 작업의 별칭|Nom dans ce lot|Nombre en este lote|Имя в этой группе|الاسم المستخدم في هذه الدفعة',
  retention:
    '旧词形的处理方式|舊詞形的處理方式|How to handle existing forms|既存の語形の扱い|기존 단어 형태 처리|Traitement des formes existantes|Tratamiento de las formas anteriores|Как поступить с прежними формами|معاملة الصيغ الحالية',
  force:
    '重置已确认的分析|重設已確認的分析|Reset confirmed analyses|確認済みの解析をリセット|확인된 분석 초기화|Réinitialiser les analyses validées|Restablecer los análisis confirmados|Сбросить подтверждённый разбор|إعادة ضبط التحليلات المؤكدة',
  tokenIndex:
    '词块位置（从 0 开始）|詞塊位置（從 0 開始）|Word position (starting at 0)|語の位置（0 始まり）|단어 위치(0부터)|Position du mot (à partir de 0)|Posición de la palabra (desde 0)|Позиция слова (с нуля)|موضع الكلمة (بدءًا من 0)',
  candidateIndex:
    '候选分析序号（从 0 开始）|候選分析序號（從 0 開始）|Analysis number (starting at 0)|解析候補番号（0 始まり）|분석 후보 번호(0부터)|Numéro de l’analyse (à partir de 0)|Número de análisis (desde 0)|Номер варианта разбора (с нуля)|رقم التحليل المرشح (بدءًا من 0)',
  sep: '分隔符|分隔符|Separator|区切り文字|구분 문자|Séparateur|Separador|Разделитель|الفاصل',
  linked:
    '建立关联|建立關聯|Link the items|関連付ける|항목 연결|Relier les éléments|Vincular los elementos|Связать записи|ربط العناصر',
  start: '起始位置|起始位置|Start position|開始位置|시작 위치|Début|Inicio|Начало|موضع البداية',
  end: '结束位置|結束位置|End position|終了位置|끝 위치|Fin|Fin|Конец|موضع النهاية',
  linkOnly:
    '仅插入链接|僅插入連結|Insert only a link|リンクのみ挿入|링크만 삽입|Insérer uniquement un lien|Insertar solo un enlace|Вставить только ссылку|إدراج رابط فقط',
  sub: '指定的小节、阶段或槽位|指定的小節、階段或槽位|Section, stage or slot|節・段階・スロット|절, 단계 또는 슬롯|Section, étape ou case|Apartado, etapa o casilla|Раздел, этап или ячейка|القسم أو المرحلة أو الخانة',
  occurrence:
    '选中哪一次出现（从 0 开始）|選取哪一次出現（從 0 開始）|Selected occurrence (starting at 0)|出現位置（0 始まり）|선택한 출현 순서(0부터)|Occurrence choisie (à partir de 0)|Aparición seleccionada (desde 0)|Номер совпадения (с нуля)|رقم الظهور المحدد (بدءًا من 0)',
  copies:
    '相同规则出现的总次数|相同規則出現的總次數|Total occurrences of the rule|同じ規則の出現回数|동일 규칙의 총 횟수|Nombre total d’occurrences de la règle|Total de apariciones de la regla|Число повторений правила|إجمالي مرات ظهور القاعدة',
  noteId: '注释|註釋|Note|注釈|주석|Note|Nota|Примечание|الملاحظة',
  previewId:
    '已核对的预览|已核對的預覽|Reviewed preview|確認済みのプレビュー|확인한 미리보기|Aperçu vérifié|Vista previa revisada|Проверенный предварительный просмотр|المعاينة التي تمت مراجعتها',
  recentId:
    '最近打开的项目|最近開啟的專案|Recent project|最近開いたプロジェクト|최근 프로젝트|Projet récent|Proyecto reciente|Недавний проект|مشروع حديث',
  daughters:
    '子语言|子語言|Daughter languages|娘言語|자손 언어|Langues filles|Lenguas hijas|Дочерние языки|اللغات المتفرعة',
  section:
    '要打开的页面|要開啟的頁面|View to open|開くページ|열 페이지|Vue à ouvrir|Vista que se abrirá|Открываемый раздел|الصفحة المطلوب فتحها',
  inspectorWidth:
    '检视器宽度（像素）|檢視器寬度（像素）|Inspector width (pixels)|インスペクターの幅（ピクセル）|검사기 너비(픽셀)|Largeur de l’inspecteur (pixels)|Ancho del inspector (píxeles)|Ширина инспектора (пиксели)|عرض لوحة الفحص (بالبكسل)',
  inspectorAuto:
    '自动调整检视器宽度|自動調整檢視器寬度|Adjust inspector width automatically|インスペクターの幅を自動調整|검사기 너비 자동 조절|Ajuster automatiquement la largeur de l’inspecteur|Ajustar automáticamente el ancho del inspector|Автоматически менять ширину инспектора|ضبط عرض لوحة الفحص تلقائيًا',
  cardHidden:
    '词条卡中隐藏的内容|詞條卡中隱藏的內容|Hidden entry card sections|単語カードで非表示にする項目|단어 카드에서 숨길 항목|Sections masquées de la fiche|Secciones ocultas de la ficha|Скрытые разделы карточки|الأقسام المخفية من بطاقة المدخل',
  include:
    '纳入导出|納入匯出|Include in export|書き出しに含める|내보내기에 포함|Inclure dans l’export|Incluir en la exportación|Включить в экспорт|تضمين في التصدير',
  markdown:
    '文档正文|文件內文|Document body|文書本文|문서 본문|Corps du document|Contenido del documento|Текст документа|متن المستند',
  mode: '模式|模式|Mode|モード|모드|Mode|Modo|Режим|الوضع',
  tokens:
    '分词结果|分詞結果|Word segmentation|単語分割の結果|단어 분리 결과|Segmentation en mots|Segmentación en palabras|Разбиение на слова|نتيجة تقسيم الكلمات',
  dataUrl:
    '内嵌文件|內嵌檔案|Embedded file|埋め込みファイル|포함된 파일|Fichier intégré|Archivo incrustado|Встроенный файл|الملف المضمّن',
  fileName:
    '文件名|檔案名稱|File name|ファイル名|파일 이름|Nom de fichier|Nombre de archivo|Имя файла|اسم الملف',
  sourcePath:
    '来源位置|來源位置|Source location|取り込み元|출처 위치|Emplacement d’origine|Ubicación de origen|Расположение источника|موقع المصدر',
  syntax:
    '句法分析|句法分析|Syntax analysis|構文解析|구문 분석|Analyse syntaxique|Análisis sintáctico|Синтаксический разбор|التحليل النحوي',
  head: '中心词|中心詞|Head word|主要語|중심어|Mot tête|Palabra núcleo|Главное слово|الكلمة الرئيسة',
  ipa: '国际音标|國際音標|IPA|国際音声記号|국제 음성 기호|Alphabet phonétique international|Alfabeto fonético internacional|Международный фонетический алфавит|الأبجدية الصوتية الدولية',
  tokenIndices:
    '词块位置（从 0 开始）|詞塊位置（從 0 開始）|Word position (starting at 0)|語の位置（0 始まり）|단어 위치(0부터)|Position du mot (à partir de 0)|Posición de la palabra (desde 0)|Позиция слова (с нуля)|موضع الكلمة (بدءًا من 0)'
}
/** 这里只枚举固定选项。值必须与指定字段的一个选项完全相同才会翻译。 */
function options(prefix: string, keys: string): Labels {
  return Object.fromEntries(keys.split(' ').map((key) => [key, '@' + prefix + '.' + key]))
}
function literal(text: string): string {
  return Array(9).fill(text).join('|')
}

const formats: Labels = {
  markdown: literal('Markdown'),
  latex: literal('LaTeX'),
  html: literal('HTML'),
  pdf: literal('PDF'),
  csv: literal('CSV'),
  folder:
    '项目文件夹|專案資料夾|Project folder|プロジェクトフォルダー|프로젝트 폴더|Dossier du projet|Carpeta del proyecto|Папка проекта|مجلد المشروع',
  readOnly:
    '纯欣赏副本|純欣賞副本|Read-only copy|読み取り専用コピー|읽기 전용 사본|Copie en lecture seule|Copia de solo lectura|Копия только для чтения|نسخة للقراءة فقط',
  study:
    '学习包|學習包|Study pack|学習パック|학습 패키지|Pack d’apprentissage|Paquete de estudio|Учебный пакет|حزمة تعلّم'
}
const folderView = options('sharedFolders', 'icons details')
const metadata = options('sharedFolders', 'tags createdAt size type')
const toolbar = options(
  'docs.tools',
  'heading bold italic sup sub font size color background ul ol code table image formula link embed anchor bookmark footnote sidenote'
)
const cards = options(
  'skin.cardBlocks',
  'header senses tags etymology history stems forms relations derived notes'
)
const values: Record<string, Labels> = {
  sep: { '-': literal('-'), '=': literal('=') },
  sign: { '+': literal('+'), '-': literal('-') },
  axis: { x: '@glyphEditor.vertical', y: '@glyphEditor.horizontal' },
  abbreviationStyle: {
    leipzig:
      '莱比锡标注|萊比錫標註|Leipzig glosses|ライプツィヒ方式|라이프치히 방식|Gloses de Leipzig|Glosas de Leipzig|Лейпцигские сокращения|مسرد لايبزيغ',
    native:
      '自定义缩写|自訂縮寫|Custom abbreviations|独自の略語|사용자 지정 약어|Abréviations personnalisées|Abreviaturas propias|Свои сокращения|الاختصارات المخصصة'
  },
  guess: {
    split: '@corpus.assignSplit',
    fold: '忽略附加符号|忽略附加符號|Ignore diacritics|補助記号を無視|발음 구별 기호 무시|Ignorer les signes diacritiques|Ignorar los diacríticos|Без учёта диакритики|تجاهل العلامات الإضافية'
  },
  format: formats,
  defaultDocFormat: { markdown: formats.markdown, html: formats.html, latex: formats.latex },
  action: {
    copy: '@sharedFolders.copy',
    move: '移动|移動|Move|移動|이동|Déplacer|Mover|Переместить|نقل',
    add: '@common.add',
    remove: '@common.delete',
    create: '@common.new',
    update: '@evolve.actions.update',
    delete: '@common.delete',
    reorder: '@lexicon.sort',
    bookmark: '@docs.tools.bookmark',
    link: '@docs.tools.link'
  },
  kind: {
    ...options(
      'docs.kinds',
      'language script ruleSet morpheme lexeme paradigm sentence phrase doc'
    ),
    ...options('pitchAccent.kinds', 'flat head medial final custom'),
    ...options('paradigms.kinds', 'none table pipeline affix affix-sca reduplication pattern'),
    ...options('paradigms.steps', 'prefix suffix infix circumfix adjust sca'),
    ...options('toneConstraints', 'initial-low max-high require-high high-run join-highs'),
    ...options('taxonomy.customKinds', 'text list'),
    ...options('lexicon.relKinds', 'synonym antonym related'),
    folder: '@sharedFolders.folder',
    orthography: '@phonology.tabs.orthography',
    phoneme: '@phonology.tabs.phonemes',
    footnote: '@docs.tools.footnote',
    sidenote: '@docs.tools.sidenote',
    external: '@lexicon.sourceKinds.external',
    entry: '@docs.kinds.lexeme',
    gloss: '@paradigms.gloss',
    dictionary: '@nav.lexicon',
    plugin: '@settings.plugins.cat'
  },
  type: {
    ...options('script.types', 'alphabet abjad abugida syllabary logographic featural mixed other'),
    ...options('morphemes.types', 'root prefix suffix infix circumfix clitic pattern particle'),
    ...options('lexicon.etyTypes', 'compound derivation soundChange borrowing inherited unknown'),
    ...options('phonology.prosodyTypes', 'none stress pitch tone')
  },
  mode: {
    ...options('toneFlow.arrowModes', 'auto up down'),
    none: '@common.none',
    selected: '@scriptScope.selected',
    one: '@displayLanguages.one',
    two: '@displayLanguages.two',
    all: '@displayLanguages.all'
  },
  retention: {
    'preserve-all': '@paradigmTools.preserveAll',
    'replace-matching': '@paradigmTools.replaceMatching',
    'replace-all': '@paradigmTools.replaceAll'
  },
  section: options(
    'nav',
    'languages phonology script soundChanges morphemes lexicon paradigms corpus phrasebook docs skin settings studyExport'
  ),
  input: { lemma: '@lexicon.lemma', stem: '@lexicon.stems', morpheme: '@morphemes.title' },
  target: options('settings.clearKinds', 'lexemes morphemes sentences phrasebook docs'),
  onReferences: {
    reject:
      '存在引用时取消|有參照時取消|Cancel if referenced|参照があれば中止|참조가 있으면 취소|Annuler en présence de références|Cancelar si hay referencias|Отменить при наличии ссылок|الإلغاء عند وجود مراجع',
    detach:
      '解除关联后删除|解除關聯後刪除|Unlink before deleting|関連付けを解除して削除|연결 해제 후 삭제|Dissocier avant de supprimer|Desvincular antes de eliminar|Разорвать связи и удалить|فك الارتباط ثم الحذف'
  },
  theme: {
    system: '@settings.themeSystem',
    light: '@settings.themeLight',
    dark: '@settings.themeDark'
  },
  locale: {
    zh: literal('中文'),
    'zh-Hant': literal('繁體中文'),
    en: literal('English'),
    ja: literal('日本語'),
    ko: literal('한국어'),
    fr: literal('Français'),
    es: literal('Español'),
    ru: literal('Русский'),
    ar: literal('العربية')
  },
  defaultFolderView: folderView,
  folderView,
  defaultFolderMetadata: metadata,
  folderMetadata: metadata,
  registerDisplay: {
    short: '@settings.registerDisplayShort',
    full: '@settings.registerDisplayFull'
  },
  order: toolbar,
  hidden: toolbar,
  cardOrder: cards,
  cardHidden: cards,
  strategy: { template: '@phonology.strategyTemplate', 'maximal-onset': '@phonology.strategyMax' },
  pitchDisplay: options('toneFlow.displayModes', 'line marks bars'),
  position: {
    ...options('toneFlow.positions', 'any initial medial final'),
    ...options('glyphMarks', 'above below overlay left right'),
    ...options('taxonomy.customPositions', 'beforeSenses afterSenses afterEtymology end')
  },
  analysisAffixPriority: options('morphemes.types', 'prefix suffix infix circumfix'),
  direction: options('phonology.dir', 'ltr rtl ttb'),
  unit: options('pitchAccent', 'syllable mora'),
  repeat: options('toneFlow.repeats', 'none last cycle'),
  side: options('toneConstraints', 'first last'),
  trigger: options(
    'toneConstraints',
    'always nucleus-initial nucleus-noninitial has-nucleus no-nucleus'
  ),
  stressPosition: options(
    'phonology.stress',
    'initial second final penult antepenult weight manual custom'
  ),
  notation: { spelling: '@phonology.testSpelling', ipa: fields.ipa },
  parens: options('script.parensModes', 'keep include omit'),
  matchBy: options('morphemes.environmentModes', 'spelling ipa both'),
  valueMatch: { all: '@morphemes.alloAll', any: '@morphemes.alloAny' },
  tokenizer: options('settings.tokenizers', 'whitespace character custom'),
  scope: options('paradigms.scopes', 'initial final full'),
  level: options('languages.groupLevels', 'family branch subbranch')
}
export function fieldLabel(key: string, locale: string): string | undefined {
  return label(fields, key, locale)
}
export function valueLabel(key: string, value: string, locale: string): string | undefined {
  if (key === 'skinPreset') {
    const preset = SKIN_PRESETS.find((item) => item.id === value)
    return locale.startsWith('zh') ? preset?.name.zh : preset?.name.en
  }
  return Object.hasOwn(values, key) ? label(values[key], value, locale) : undefined
}
