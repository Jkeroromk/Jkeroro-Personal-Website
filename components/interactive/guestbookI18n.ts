'use client'

// 留言墙的多语言文案（旧的列表版和黑板版共用）
import { useState, useEffect } from 'react'

export type Translations = {
  title: string
  subtitle: string
  cancel: string
  addEntry: string
  success: string
  pending: string
  namePlaceholder: string
  messagePlaceholder: string
  emptyError: string
  submitting: string
  submit: string
  empty: string
  viewAll: (n: number) => string
  allEntries: string
  entriesCount: (n: number) => string
  loading: string
  networkError: string
  submitError: string
  anonymous: string
  // 黑板版本用到的
  draw: string
  drawDone: string
  wipe: string
  prevPage: string
  nextPage: string
  close: string
  drawHint: string
  writeTitle: string
}

export const translations: Record<string, Translations> = {
  zh: {
    title: '留言墙',
    subtitle: '留下你的足迹 ✨',
    cancel: '取消',
    addEntry: '+ 留言',
    success: '留言成功，谢谢你的到来！🎉',
    pending: '收到啦，审核后就会显示 🙏',
    namePlaceholder: '你的名字（最多20字）',
    messagePlaceholder: '留下你想说的话（最多150字）',
    emptyError: '名字和留言都不能为空',
    submitting: '提交中...',
    submit: '提交留言',
    empty: '还没有留言，来做第一个吧 👋',
    viewAll: (n) => `查看全部 ${n} 条留言 →`,
    allEntries: '全部留言',
    entriesCount: (n) => `${n} 条`,
    loading: '加载中...',
    networkError: '网络错误，请重试',
    submitError: '提交失败，请重试',
    anonymous: '匿名访客',
    draw: '在黑板上画画',
    drawDone: '画好了',
    wipe: '擦黑板',
    prevPage: '上一页',
    nextPage: '下一页',
    close: '关闭',
    drawHint: '拖动就能画，画的只有你自己看得到',
    writeTitle: '写在黑板上',
  },
  en: {
    title: 'Guestbook',
    subtitle: 'Leave your mark ✨',
    cancel: 'Cancel',
    addEntry: '+ Sign',
    success: 'Signed! Thanks for visiting! 🎉',
    pending: 'Got it! It will show up after a quick review 🙏',
    namePlaceholder: 'Your name (max 20 chars)',
    messagePlaceholder: 'Leave a message (max 150 chars)',
    emptyError: 'Name and message are required',
    submitting: 'Submitting...',
    submit: 'Submit',
    empty: 'No entries yet — be the first! 👋',
    viewAll: (n) => `View all ${n} entries →`,
    allEntries: 'All Entries',
    entriesCount: (n) => `${n} entries`,
    loading: 'Loading...',
    networkError: 'Network error, please try again',
    submitError: 'Submission failed, please try again',
    anonymous: 'Anonymous',
    draw: 'Doodle',
    drawDone: 'Done',
    wipe: 'Wipe',
    prevPage: 'Previous page',
    nextPage: 'Next page',
    close: 'Close',
    drawHint: 'Drag to draw. Doodles are only visible to you',
    writeTitle: 'Write on the board',
  },
  ja: {
    title: 'ゲストブック',
    subtitle: '足跡を残してね ✨',
    cancel: 'キャンセル',
    addEntry: '+ 記入',
    success: '記入完了！ご来訪ありがとう！🎉',
    pending: '受け付けました！確認後に表示されます 🙏',
    namePlaceholder: 'お名前（20文字以内）',
    messagePlaceholder: 'メッセージを残してね（150文字以内）',
    emptyError: 'お名前とメッセージを入力してください',
    submitting: '送信中...',
    submit: '送信',
    empty: 'まだ記入がありません。最初の方になろう 👋',
    viewAll: (n) => `全 ${n} 件を見る →`,
    allEntries: '全ての記入',
    entriesCount: (n) => `${n} 件`,
    loading: '読み込み中...',
    networkError: 'ネットワークエラー、もう一度お試しください',
    submitError: '送信失敗、もう一度お試しください',
    anonymous: '匿名',
    draw: 'らくがき',
    drawDone: '完了',
    wipe: '黒板を消す',
    prevPage: '前のページ',
    nextPage: '次のページ',
    close: '閉じる',
    drawHint: 'ドラッグで描けます（自分にだけ見えます）',
    writeTitle: '黒板に書く',
  },
  ko: {
    title: '방명록',
    subtitle: '발자취를 남겨보세요 ✨',
    cancel: '취소',
    addEntry: '+ 작성',
    success: '작성 완료! 방문해 주셔서 감사해요! 🎉',
    pending: '접수됐어요! 확인 후 표시돼요 🙏',
    namePlaceholder: '이름 (최대 20자)',
    messagePlaceholder: '메시지를 남겨주세요 (최대 150자)',
    emptyError: '이름과 메시지를 입력해주세요',
    submitting: '제출 중...',
    submit: '제출',
    empty: '아직 방명록이 없어요. 첫 번째 작성자가 되어보세요 👋',
    viewAll: (n) => `전체 ${n}개 보기 →`,
    allEntries: '전체 방명록',
    entriesCount: (n) => `${n}개`,
    loading: '불러오는 중...',
    networkError: '네트워크 오류, 다시 시도해주세요',
    submitError: '제출 실패, 다시 시도해주세요',
    anonymous: '익명',
    draw: '낙서하기',
    drawDone: '완료',
    wipe: '칠판 지우기',
    prevPage: '이전 페이지',
    nextPage: '다음 페이지',
    close: '닫기',
    drawHint: '드래그해서 그려보세요 (나만 보여요)',
    writeTitle: '칠판에 쓰기',
  },
  fr: {
    title: 'Livre d\'or',
    subtitle: 'Laissez votre trace ✨',
    cancel: 'Annuler',
    addEntry: '+ Signer',
    success: 'Signé ! Merci de votre visite ! 🎉',
    pending: 'Reçu ! Il apparaîtra après vérification 🙏',
    namePlaceholder: 'Votre nom (max 20 caractères)',
    messagePlaceholder: 'Laissez un message (max 150 caractères)',
    emptyError: 'Le nom et le message sont requis',
    submitting: 'Envoi...',
    submit: 'Envoyer',
    empty: 'Aucune entrée pour l\'instant — soyez le premier ! 👋',
    viewAll: (n) => `Voir les ${n} entrées →`,
    allEntries: 'Toutes les entrées',
    entriesCount: (n) => `${n} entrées`,
    loading: 'Chargement...',
    networkError: 'Erreur réseau, veuillez réessayer',
    submitError: 'Échec de l\'envoi, veuillez réessayer',
    anonymous: 'Anonyme',
    draw: 'Dessiner',
    drawDone: 'Terminé',
    wipe: 'Effacer',
    prevPage: 'Page précédente',
    nextPage: 'Page suivante',
    close: 'Fermer',
    drawHint: 'Glissez pour dessiner (visible par vous seul)',
    writeTitle: 'Écrire au tableau',
  },
  es: {
    title: 'Libro de visitas',
    subtitle: 'Deja tu huella ✨',
    cancel: 'Cancelar',
    addEntry: '+ Firmar',
    success: '¡Firmado! ¡Gracias por tu visita! 🎉',
    pending: '¡Recibido! Aparecerá tras una revisión 🙏',
    namePlaceholder: 'Tu nombre (máx. 20 caracteres)',
    messagePlaceholder: 'Deja un mensaje (máx. 150 caracteres)',
    emptyError: 'El nombre y el mensaje son obligatorios',
    submitting: 'Enviando...',
    submit: 'Enviar',
    empty: 'Sin entradas aún — ¡sé el primero! 👋',
    viewAll: (n) => `Ver las ${n} entradas →`,
    allEntries: 'Todas las entradas',
    entriesCount: (n) => `${n} entradas`,
    loading: 'Cargando...',
    networkError: 'Error de red, intenta de nuevo',
    submitError: 'Error al enviar, intenta de nuevo',
    anonymous: 'Anónimo',
    draw: 'Dibujar',
    drawDone: 'Listo',
    wipe: 'Borrar',
    prevPage: 'Página anterior',
    nextPage: 'Página siguiente',
    close: 'Cerrar',
    drawHint: 'Arrastra para dibujar (solo tú lo ves)',
    writeTitle: 'Escribir en la pizarra',
  },
}

export function useLocale(): Translations {
  const [t, setT] = useState<Translations>(translations.en)
  useEffect(() => {
    const lang = navigator.language.split('-')[0].toLowerCase()
    setT(translations[lang] ?? translations.en)
  }, [])
  return t
}
