/**
 * Fills an empty academy with invented people: the seven sports of the website, two coaches in each, two teams per coach, and families for every team.
 * Prints their sign-in details as JSON. Refuses an academy that already has any person or sport in it.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { Pool } from 'pg';
import { hashPassword } from './auth/auth.service';
import { loadConfig } from './config';
import { Attendance, Db, EventType, Role } from './db';
import { tell } from './notifications/tell';

interface Squad { name: string; ages: [number, number] }
interface Trainer { name: string; qualifications: string; squads: [Squad, Squad]; message: [string, string] }
interface Discipline { sport: string; description: string; ages: [number, number]; venue: [string, string]; coaches: [Trainer, Trainer] }

const academy: Discipline[] = [
  { sport: 'Swimming', description: 'Four strokes, starts and turns, from first lengths to competition.', ages: [6, 16], venue: ['Swimming pool', 'East building'], coaches: [
    { name: 'Hany Fouad', qualifications: 'Swimming teacher, level 2. Lifeguard. 9 years with beginners.', squads: [{ name: 'Dolphins', ages: [6, 9] }, { name: 'Marlins', ages: [10, 12] }], message: ['Bring two towels', 'The changing rooms are cold this week. Please bring a second towel and a warm top.'] },
    { name: 'Rania Selim', qualifications: 'Competitive swimming coach, level 3. Former butterfly swimmer.', squads: [{ name: 'Sharks', ages: [11, 13] }, { name: 'Barracudas', ages: [14, 16] }], message: ['Timed lengths next week', 'We time 100 metres freestyle at the next session. Sleep early and eat two hours before.'] }] },
  { sport: 'Running', description: 'Sprints, relays and distance on the track.', ages: [7, 17], venue: ['Running track', 'Main stadium'], coaches: [
    { name: 'Tarek Mansour', qualifications: 'Sprint and hurdles coach, level 2. Sports science degree.', squads: [{ name: 'Sprinters', ages: [8, 11] }, { name: 'Hurdlers', ages: [12, 14] }], message: ['Spikes are allowed now', 'Runners who have track spikes can bring them. Ordinary running shoes are still fine.'] },
    { name: 'Dina Shawky', qualifications: 'Middle and long distance coach, level 3. Marathon runner.', squads: [{ name: 'Pacers', ages: [10, 13] }, { name: 'Long distance', ages: [14, 17] }], message: ['Drink before you arrive', 'We run longer from this week. Drink water before training and bring a full bottle.'] }] },
  { sport: 'Football', description: 'Small-sided games for the youngest, full pitch from twelve.', ages: [6, 17], venue: ['Main pitch', 'North field'], coaches: [
    { name: 'Mostafa Gaber', qualifications: 'Youth football coach, C licence. 12 years with under-12s.', squads: [{ name: 'Falcons', ages: [6, 9] }, { name: 'Lions', ages: [10, 12] }], message: ['Shin pads, please', 'Nobody plays without shin pads from now on. Tell me if you need to borrow a pair.'] },
    { name: 'Sherif Attia', qualifications: 'Football coach, B licence. Former goalkeeper.', squads: [{ name: 'Eagles', ages: [12, 14] }, { name: 'Wolves', ages: [15, 17] }], message: ['Goalkeepers start early', 'Goalkeepers warm up 15 minutes before the others at every session this month.'] }] },
  { sport: 'Basketball', description: 'Ball handling, shooting and team play indoors.', ages: [8, 17], venue: ['Indoor court', 'Sports hall'], coaches: [
    { name: 'Laila Zaki', qualifications: 'Basketball coach, level 2. School sports teacher.', squads: [{ name: 'Rockets', ages: [8, 10] }, { name: 'Comets', ages: [11, 13] }], message: ['New training balls', 'The new size 5 balls are here. Younger players will find shooting easier.'] },
    { name: 'Amr Helmy', qualifications: 'Basketball coach, level 3. Played as point guard for 10 years.', squads: [{ name: 'Hawks', ages: [13, 15] }, { name: 'Titans', ages: [15, 17] }], message: ['Learn the two plays', 'Please know both plays by heart before the next tactics session.'] }] },
  { sport: 'Volleyball', description: 'Serve, set and spike on sand.', ages: [9, 17], venue: ['Sand court', 'West field'], coaches: [
    { name: 'Nihal Fekry', qualifications: 'Volleyball coach, level 2. Former national league setter.', squads: [{ name: 'Setters', ages: [9, 11] }, { name: 'Spikers', ages: [12, 13] }], message: ['Sand socks help', 'The sand gets hot in the afternoon. Sand socks or old thick socks are a good idea.'] },
    { name: 'Bassem Taha', qualifications: 'Beach volleyball coach, level 3.', squads: [{ name: 'Blockers', ages: [13, 15] }, { name: 'Servers', ages: [15, 17] }], message: ['Pairs for this month', 'We play in pairs this month. I will tell you your partner at the next session.'] }] },
  { sport: 'Tennis', description: 'From soft balls and short courts to match play.', ages: [7, 17], venue: ['Tennis court', 'South field'], coaches: [
    { name: 'Karim Lashin', qualifications: 'Tennis coach, level 2. Works with beginners.', squads: [{ name: 'Volley', ages: [7, 9] }, { name: 'Topspin', ages: [10, 12] }], message: ['Rackets to borrow', 'We have junior rackets to borrow. Please ask before you buy one.'] },
    { name: 'Farah Nour', qualifications: 'Tennis coach, level 3. Tournament referee.', squads: [{ name: 'Baseline', ages: [12, 14] }, { name: 'Match point', ages: [15, 17] }], message: ['Practice matches', 'The next fitness session ends with short practice matches. Bring water and a cap.'] }] },
  { sport: 'Fitness', description: 'Safe strength, balance and endurance for older players.', ages: [14, 17], venue: ['Fitness hall', 'Sports hall'], coaches: [
    { name: 'Walid Gad', qualifications: 'Strength coach. First aid instructor.', squads: [{ name: 'Starters', ages: [14, 15] }, { name: 'Lifters', ages: [16, 17] }], message: ['Technique before weight', 'Nobody adds weight until I have checked your technique. Ask me at any session.'] },
    { name: 'Salwa Amin', qualifications: 'Fitness coach and physiotherapist.', squads: [{ name: 'Movers', ages: [14, 15] }, { name: 'Engines', ages: [16, 17] }], message: ['Tell me about injuries', 'If anything hurts, tell me before we start. There is always another exercise.'] }] },
];

/** One family each: surname, parent, children. Children of one family are put in different sports. */
const families = `Adham|Mariam|Omar,Salma
Abaza|Khaled|Yassin
Badawi|Heba|Nour,Ziad
Barakat|Ashraf|Malak
Darwish|Noha|Adam,Farida
Diab|Wael|Hamza
Eid|Samar|Jana,Marwan
Ezzat|Hisham|Kenzy
Farag|Abeer|Seif,Habiba
Fathy|Ihab|Zeina
Galal|Riham|Ali,Lina
Ghoneim|Magdy|Mazen
Habib|Nesma|Talia,Younis
Hamdy|Ayman|Retaj
Hegazy|Inas|Anas,Judy
Ibrahim|Osama|Hana
Kamel|Shaimaa|Taher,Rawan
Khalil|Emad|Bassel
Lotfy|Ghada|Celine,Fares
Maher|Hossam|Nada
Metwally|Yasmin|Sameh,Layan
Morsi|Alaa|Aser
Naguib|Hala|Maya,Eyad
Nasser|Tamer|Logain
Osman|Eman|Moaz,Aya
Qandil|Ramy|Khadija
Raafat|Doaa|Nadim,Tia
Ragab|Sayed|Amina
Rashad|Mai|Rayan,Sandy
Rizk|George|Mira
Saad|Asmaa|Belal,Haya
Sabry|Medhat|Kareem
Salama|Naglaa|Dana,Ibrahim
Samy|Fady|Clara
Seddik|Rasha|Hazem,Mennah
Shaheen|Atef|Tamara
Shalaby|Nermin|Loay,Rodina
Sharaf|Essam|Hoor
Soliman|Amira|Zain,Gamila
Tawfik|Nabil|Sofia
Wahba|Marwa|Murad,Lujain
Yehia|Sameer|Alia
Younes|Hanan|Selim,Perla
Zahran|Bahaa|Nelly
Zidan|Lobna|Yahia,Carma
Adly|Raouf|Ingy
Amer|Safaa|Hady,Roaa
Anwar|Gamal|Lara
Ashour|Manal|Akram,Yara
Aziz|Peter|Monica
Bakr|Soha|Ragheb,Elena
Fahmy|Adel|Sidra
Gohar|Nahla|Wassim
Hafez|Reda|Laith,Nourhan
Hosny|Dalia|Karma,Sherif
Imam|Yasser|Tarek,Hagar
Issa|Maha|Joudy,Fouad
Kandil|Mahmoud|Rokaya,Ammar
Labib|Mervat|Marina,Andrew
Mahfouz|Hatem|Sara,Hussein
Makram|Irini|Youstina,Mina
Mounir|Kamal|Shahd,Ezz
Nagy|Wafaa|Rana,Mostafa
Negm|Sobhy|Alaa,Basma
Omran|Hoda|Seba,Moataz
Radwan|Fathi|Nadeen,Ismail
Refaat|Azza|Malika,Yousri
Sadek|Maged|Engy,Ramez
Saleh|Fatma|Toqa,Abdallah
Sami|Louay|Reem,Ghassan
Selim|Nevine|Passant,Haitham
Shafik|Moheb|Verina,Karas
Sultan|Bushra|Leen,Faisal
Taher|Anwar|Menna,Rashad
Wagdy|Sahar|Nayera,Diaa
Yassin|Khalid|Lamar,Amir
Zaki|Ola|Salsabil,Hatem
Zayed|Ehab|Mariam,Suhail
Zohdy|Rabab|Farah,Naguib`.split('\n').map((line) => { const [surname, parent, children] = line.split('|') as [string, string, string]; return { surname, parent, children: children.split(',') }; });

const medical = ['Asthma. Keeps an inhaler in the kit bag.', 'Allergic to peanuts.', 'Wears contact lenses.', 'Type 1 diabetes. Checks blood sugar before training.', 'Allergic to bee stings.'];
const experiences = ['some', 'none', 'competitive', 'some'] as const;
const DAY = 86_400_000;
const WEEKS = { past: 6, coming: 6 };

async function main() {
  const config = loadConfig();
  const db = new Db(new Pool({ connectionString: config.databaseUrl }));
  const accounts: Record<string, unknown>[] = [];
  await db.transaction().execute(async (tx) => {
    const { rows: [used] } = await sql<{ any: boolean }>`SELECT EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM sports) AS any`.execute(tx);
    if (used!.any) throw new Error('This academy already has people or sports in it. Sample data only goes into an empty one.');

    let phones = 0;
    const phone = () => `+20 100 000 ${String(++phones).padStart(4, '0')}`;
    const person = async (role: Role, fullName: string, extra: object, facts: { phone?: string; qualifications?: string } = {}) => {
      const email = `${fullName.toLowerCase().replace(/ /g, '.')}@${config.academySlug}.test`;
      const password = randomBytes(9).toString('base64url');
      const { id } = await tx.insertInto('users').values({ full_name: fullName, email, username: null, role, password_hash: await hashPassword(password), ...facts }).returning('id').executeTakeFirstOrThrow();
      accounts.push({ academyCode: config.academySlug, fullName, role, email, password, ...extra });
      return id;
    };
    const { rows: [clock] } = await sql<{ today: string }>`SELECT (now() AT TIME ZONE ${config.timeZone})::date AS today`.execute(tx);
    const today = Date.parse(`${clock!.today}T00:00:00Z`);
    const dayAt = (offset: number) => new Date(today + offset * DAY).toISOString().slice(0, 10);

    const admin = await person('admin', 'Nadia Kassem', {});
    // Every other child of the list goes to the next sport, so brothers and sisters train different things.
    const waiting = families.flatMap((family) => family.children.map((first) => ({ family, first })));
    const parents = new Map<string, { id: string; phone: string; children: string[] }>();
    for (const { surname, parent, children } of families) {
      const number = phone();
      const names = children.map((c) => `${c} ${surname}`);
      parents.set(surname, { id: await person('parent', `${parent} ${surname}`, { children: names }, { phone: number }), phone: number, children: names });
    }

    const teams: { id: string; coachId: string; venueId: string; players: string[]; lane: number; second: boolean }[] = [];
    for (const [s, { sport, description, ages, venue, coaches }] of academy.entries()) {
      const { id: sportId } = await tx.insertInto('sports').values({ name: sport, description, min_age: ages[0], max_age: ages[1] }).returning('id').executeTakeFirstOrThrow();
      const { id: venueId } = await tx.insertInto('venues').values({ name: venue[0], address: venue[1] }).returning('id').executeTakeFirstOrThrow();
      for (const [c, coach] of coaches.entries()) {
        const coachId = await person('coach', coach.name, { sport, groups: coach.squads.map((q) => q.name) }, { phone: phone(), qualifications: coach.qualifications });
        for (const [q, squad] of coach.squads.entries()) {
          const { id } = await tx.insertInto('teams').values({ sport_id: sportId, name: squad.name, min_age: squad.ages[0], max_age: squad.ages[1] }).returning('id').executeTakeFirstOrThrow();
          await tx.insertInto('team_coaches').values({ team_id: id, coach_id: coachId }).execute();
          teams.push({ id, coachId, venueId, players: [], lane: c, second: q === 1 });
        }
      }
      // Each team in turn takes the children whose place in the list falls to it.
      const mine = waiting.filter((_, i) => i % academy.length === s);
      for (const [i, { family, first }] of mine.entries()) {
        const t = i % 4;
        const team = teams[s * 4 + t]!;
        const trainer = coaches[t >> 1]!;
        const squad = trainer.squads[t % 2]!;
        const fullName = `${first} ${family.surname}`;
        const parent = parents.get(family.surname)!;
        const years = squad.ages[0] + ((i >> 2) % (squad.ages[1] - squad.ages[0] + 1));
        const born = new Date(today - (20 + ((i * 67 + s * 41) % 320)) * DAY);
        born.setUTCFullYear(born.getUTCFullYear() - years);
        const userId = await person('player', fullName, { sport, group: squad.name, coach: trainer.name, parent: `${family.parent} ${family.surname}` });
        const { id } = await tx.insertInto('players').values({ user_id: userId, full_name: fullName, date_of_birth: born.toISOString().slice(0, 10), phone: parent.phone,
          email: null, medical_notes: i % 6 === 2 ? medical[(i + s) % medical.length]! : null }).returning('id').executeTakeFirstOrThrow();
        await tx.insertInto('team_players').values({ team_id: team.id, player_id: id, status: i === 7 + s ? 'injured' : 'active' }).execute();
        await tx.insertInto('guardians').values({ player_id: id, parent_id: parent.id }).execute();
        await tx.insertInto('enrolments').values({ player_id: id, sport_id: sportId, experience: experiences[i % 4]!, emergency_name: `${family.parent} ${family.surname}`, emergency_phone: parent.phone, notes: null }).execute();
        team.players.push(id);
      }
    }

    // First team of a coach on Saturday and Tuesday, second on Sunday and Wednesday; the two coaches of a sport share its venue one after the other.
    for (const [n, team] of teams.entries()) {
      const from = team.lane === 0 ? '16:00' : '17:30';
      const to = team.lane === 0 ? '17:15' : '18:45';
      for (const [half, weekday] of (team.second ? [0, 3] : [6, 2]).entries()) {
        const type: EventType = half === 0 ? 'training' : n % 3 === 2 ? 'tactics' : 'fitness';
        const series_id = randomUUID();
        const next = (weekday - new Date(today).getUTCDay() + 7) % 7;
        for (let week = -WEEKS.past; week < WEEKS.coming; week++) {
          const day = dayAt(next + week * 7);
          const moment = (time: string) => sql<Date>`(${`${day} ${time}`}::timestamp AT TIME ZONE ${config.timeZone})`;
          const event = await tx.insertInto('events').values({ type, team_id: team.id, coach_id: team.coachId, venue_id: team.venueId, starts_at: moment(from), ends_at: moment(to), series_id })
            .returning(['id', 'ends_at']).executeTakeFirstOrThrow();
          if (event.ends_at.getTime() > Date.now()) continue;
          const marks = team.players.map((player_id, i) => {
            const roll = (i * 7 + (week + WEEKS.past) * 5 + half * 3 + n * 11) % 17;
            const status: Attendance = roll < 12 ? 'present' : roll < 14 ? 'late' : roll < 15 ? 'excused' : 'absent';
            return { event_id: event.id, player_id, status, recorded_by: team.coachId, recorded_at: event.ends_at };
          });
          await tx.insertInto('attendance').values(marks).execute();
          await tx.updateTable('events').set({ attendance_locked_at: event.ends_at, attendance_locked_by: team.coachId }).where('id', '=', event.id).execute();
        }
      }
    }

    for (const [i, coach] of academy.flatMap((d) => d.coaches).entries()) {
      const own = teams.slice(i * 2, i * 2 + 2);
      await tell(tx, { kind: 'message', facts: { title: coach.message[0], text: coach.message[1], from: coach.name }, teamIds: own.map((o) => o.id), coachIds: 'all', by: own[0]!.coachId, except: own[0]!.coachId });
    }
    await tell(tx, { kind: 'message', facts: { title: 'Welcome to the new season', text: 'Sessions, attendance and messages for every team are now here.', from: 'Nadia Kassem' }, teamIds: teams.map((o) => o.id), coachIds: 'all', by: admin });
  });
  await db.pool.end();
  process.stdout.write(JSON.stringify(accounts, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
