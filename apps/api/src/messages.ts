import { HttpException } from '@nestjs/common';

export type Language = 'en' | 'ar';
type Text = string | ((value: number | string) => string);

/** Everything the API says to a person. Both languages are required, so a missing one does not compile. */
const texts = {
  signInFirst: { en: 'Sign in to continue.', ar: 'سجّل الدخول للمتابعة.' },
  sessionEnded: { en: 'Your session has ended. Sign in again.', ar: 'انتهت جلستك. سجّل الدخول مرة أخرى.' },
  wrongDetails: { en: 'Those sign-in details are not right.', ar: 'بيانات الدخول غير صحيحة.' },
  locked: {
    en: (minutes) => `Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or reset your password.`,
    ar: (minutes) => `محاولات كثيرة. حاول مرة أخرى لاحقًا أو أعد تعيين كلمة المرور. الدقائق المتبقية: ${minutes}.`,
  },
  linkExpired: { en: 'This link has expired or was already used. Ask for a new one.', ar: 'انتهت صلاحية هذا الرابط أو سبق استخدامه. اطلب رابطًا جديدًا.' },
  noAccess: { en: 'Your account does not have access to this.', ar: 'حسابك لا يملك صلاحية الوصول إلى هذا.' },
  notFound: { en: 'This was not found. It may have been removed.', ar: 'لم نعثر على هذا. ربما تمت إزالته.' },
  invalid: { en: 'Some details are missing or not valid. Check them and try again.', ar: 'بعض البيانات ناقصة أو غير صحيحة. راجعها وحاول مرة أخرى.' },
  serverProblem: { en: 'The server hit a problem and did not save your change. Try again.', ar: 'حدثت مشكلة في الخادم ولم يُحفظ التغيير. حاول مرة أخرى.' },
  passwordLength: { en: 'Use a password of 10 to 128 characters.', ar: 'استخدم كلمة مرور من 10 إلى 128 حرفًا.' },
  usernameShape: { en: 'Usernames use 3 to 30 letters, digits, dots, dashes or underscores.', ar: 'اسم المستخدم من 3 إلى 30 حرفًا لاتينيًا أو رقمًا، ويجوز استخدام النقطة والشرطة والشرطة السفلية.' },
  emailShape: { en: 'Enter a full email address, like name@example.com.', ar: 'أدخل بريدًا إلكترونيًا كاملًا، مثل \u2066name@example.com\u2069.' },
  phoneShape: { en: 'Enter a phone number with 6 to 20 digits.', ar: 'أدخل رقم هاتف من 6 إلى 20 رقمًا.' },
  nameShape: { en: 'Enter a name of 2 to 120 characters.', ar: 'أدخل اسمًا من حرفين إلى 120 حرفًا.' },
  birthDate: { en: 'Enter a real date of birth in the past.', ar: 'أدخل تاريخ ميلاد صحيحًا في الماضي.' },
  changedMeanwhile: { en: 'Someone else changed this while you were editing, so nothing was saved. Cancel, look at the new details and edit again.', ar: 'غيّر شخص آخر هذه البيانات أثناء تعديلك، لذلك لم يُحفظ شيء. ألغِ التعديل وراجع البيانات الجديدة ثم عدّل مرة أخرى.' },
  playerExists: { en: 'There is already a player with this name and date of birth, perhaps in the archive. Add another only if it is a different person.', ar: 'يوجد لاعب بهذا الاسم وتاريخ الميلاد، وربما يكون في الأرشيف. لا تضف آخر إلا إذا كان شخصًا مختلفًا.' },
  lastAdmin: { en: 'The academy needs at least one administrator who can sign in.', ar: 'تحتاج الأكاديمية إلى مدير واحد على الأقل يستطيع تسجيل الدخول.' },
  ageRange: { en: 'The youngest age cannot be above the oldest age.', ar: 'لا يمكن أن يكون أصغر عمر أكبر من أكبر عمر.' },
  accountExists: { en: 'An account already uses that email or username.', ar: 'يوجد حساب يستخدم هذا البريد الإلكتروني أو اسم المستخدم.' },
  alreadyActive: { en: 'This person has already chosen a password. They can use “Forgot your password?”.', ar: 'اختار هذا الشخص كلمة مرور بالفعل. يمكنه استخدام «نسيت كلمة المرور؟».' },
  notYourself: { en: 'You cannot archive your own account. Ask another administrator.', ar: 'لا يمكنك أرشفة حسابك. اطلب ذلك من مدير آخر.' },
  sportExists: { en: 'A sport with that name already exists.', ar: 'توجد رياضة بهذا الاسم بالفعل.' },
  teamExists: { en: 'This sport already has a team with that name.', ar: 'يوجد فريق بهذا الاسم في هذه الرياضة بالفعل.' },
  sportInUse: { en: 'This sport has teams or enrolled players, so it cannot be deleted. Archive it instead.', ar: 'لهذه الرياضة فرق أو لاعبون مسجلون، لذلك لا يمكن حذفها. يمكنك أرشفتها.' },
  sportClosed: { en: 'This sport is archived. Choose another one.', ar: 'هذه الرياضة مؤرشفة. اختر رياضة أخرى.' },
  sportAges: { en: (ages) => `This sport is for ages ${ages}.`, ar: (ages) => `هذه الرياضة للأعمار: \u2066${ages}\u2069.` },
  venueExists: { en: 'A venue with that name already exists.', ar: 'يوجد مكان بهذا الاسم بالفعل.' },
  venueClosed: { en: 'This venue is archived. Choose another one.', ar: 'هذا المكان مؤرشف. اختر مكانًا آخر.' },
  coachNotInTeam: { en: 'Choose a coach who is assigned to this team.', ar: 'اختر مدربًا معيّنًا لهذا الفريق.' },
  eventDay: { en: 'Enter a real date, from one year ago to two years ahead.', ar: 'أدخل تاريخًا صحيحًا، من سنة مضت إلى سنتين قادمتين.' },
  eventTime: { en: 'Enter the times like 17:30.', ar: 'أدخل الوقت بهذا الشكل: \u206617:30\u2069.' },
  eventLength: { en: 'The end must come after the start, at most 12 hours later.', ar: 'يجب أن تكون النهاية بعد البداية، وبحد أقصى 12 ساعة.' },
  eventRepeat: { en: 'The last day of the repeat must be on or after the first, within one year.', ar: 'يجب أن يكون آخر يوم للتكرار في يوم البداية أو بعده، وخلال سنة واحدة.' },
  noSuchTime: { en: (day) => `The clocks change on ${day}, and that time does not exist. Choose another time.`, ar: (day) => `تتغير الساعة يوم \u2066${day}\u2069، وهذا الوقت غير موجود فيه. اختر وقتًا آخر.` },
  eventClash: { en: 'This overlaps something already booked, so nothing was saved.', ar: 'يتعارض هذا مع حجز موجود، لذلك لم يُحفظ شيء.' },
  eventCancelled: { en: 'This session was cancelled. Add a new one instead.', ar: 'أُلغيت هذه الحصة. أضف حصة جديدة بدلًا منها.' },
  eventStarted: { en: 'This session has already started, so it cannot be cancelled.', ar: 'بدأت هذه الحصة بالفعل، لذلك لا يمكن إلغاؤها.' },
  eventAttended: { en: 'Attendance was already recorded for this session, so its team cannot change and it cannot move to a later time.', ar: 'سُجّل الحضور لهذه الحصة بالفعل، لذلك لا يمكن تغيير فريقها أو نقلها إلى موعد لاحق.' },
  attendanceEarly: { en: 'Attendance can be recorded once the session starts.', ar: 'يمكن تسجيل الحضور بعد بداية الحصة.' },
  attendanceNotOver: { en: 'The list can be locked once the session is over.', ar: 'يمكن اعتماد القائمة بعد انتهاء الحصة.' },
  attendanceLocked: { en: 'The attendance list is locked. An administrator can open it again.', ar: 'قائمة الحضور معتمدة ولا يمكن تغييرها. يستطيع المدير فتحها مرة أخرى.' },
  attendanceEmpty: { en: 'Mark at least one player first.', ar: 'سجّل حضور لاعب واحد على الأقل أولًا.' },
  notOnList: { en: 'One of these players is not in the team. Open the list again.', ar: 'أحد هؤلاء اللاعبين ليس في الفريق. افتح القائمة مرة أخرى.' },
  markedMeanwhile: { en: 'Someone else marked one of these players a moment ago, so this was not saved. The list now shows their mark.', ar: 'سجّل شخص آخر حضور أحد هؤلاء اللاعبين قبل لحظات، لذلك لم يُحفظ هذا. تظهر القائمة الآن بما سجّله.' },
  listChanged: { en: 'The list changed while you were looking at it, so it was not locked. Check it again.', ar: 'تغيرت القائمة أثناء مراجعتها، لذلك لم تُعتمد. راجعها مرة أخرى.' },
  nobodyToTell: { en: 'There is nobody to send this to. These teams have no players or coaches with an account.', ar: 'لا يوجد من يستلم هذه الرسالة. لا يوجد في هذه الفرق لاعبون أو مدربون لديهم حسابات.' },
  messageTitle: { en: 'Enter a title of 2 to 80 characters.', ar: 'أدخل عنوانًا من حرفين إلى 80 حرفًا.' },
  messageText: { en: 'Enter a message of up to 1,000 characters.', ar: 'أدخل رسالة لا تزيد على 1000 حرف.' },
  messageTeams: { en: 'Choose at least one team.', ar: 'اختر فريقًا واحدًا على الأقل.' },
  archivedRecord: { en: 'One of these records is archived. Restore it first.', ar: 'أحد هذه السجلات مؤرشف. استعده أولًا.' },
} satisfies Record<string, Record<Language, Text>>;

export type MessageKey = keyof typeof texts;
export const isMessageKey = (key: string): key is MessageKey => Object.hasOwn(texts, key);

export function say(language: Language, key: MessageKey, value: number | string = ''): string {
  const text: Text = texts[key][language];
  return typeof text === 'string' ? text : text(value);
}

export const languageOf = (acceptLanguage = ''): Language => (/^\s*ar\b/i.test(acceptLanguage) ? 'ar' : 'en');

/** The only way the API refuses something. The error filter says it in the caller's language. */
export class Problem extends HttpException {
  constructor(status: number, readonly key: MessageKey, readonly value?: number | string, readonly details?: object) {
    super(say('en', key, value), status);
  }
}
