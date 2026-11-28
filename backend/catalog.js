// Deterministic campus catalog: floors, rooms, faculty, batches, and clash-free
// weekly timetables for every (course, semester, batch) combination.

const COURSES = [
  'MCA',
  'Computer Engineering',
  'Information Technology',
  'Electronics & Telecom',
  'Data Science',
  'AI & ML',
];

const BATCHES = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'];
const SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8];

const FLOORS = [
  { id: 1, level: 0, name: 'Ground Floor' },
  { id: 2, level: 1, name: 'First Floor' },
  { id: 3, level: 2, name: 'Second Floor (MCA & CS)' },
  { id: 4, level: 3, name: 'Third Floor (IT & EXTC)' },
  { id: 5, level: 4, name: 'Fourth Floor (AI & DS)' },
  { id: 6, level: 5, name: 'Fifth Floor (Research & Labs)' },
];

const FLOOR_LAB_NAMES = [
  ['Hardware Lab', 'IoT Lab', 'Embedded Lab', 'Electronics Lab'],
  ['Networks Lab', 'Systems Lab', 'OS Lab', 'Linux Lab'],
  ['DBMS Lab', 'Web Tech Lab', 'Cloud Lab', 'Java Lab'],
  ['VLSI Lab', 'DSP Lab', 'Cyber Security Lab', 'Software Engg Lab'],
  ['AI & ML Lab', 'Data Science Lab', 'Deep Learning Lab', 'Big Data Lab'],
  ['Capstone Lab', 'Research Lab', 'Innovation Lab', 'Robotics Lab'],
];

const TEACHERS = [
  { id: 1, name: 'Dr. A. Sharma', email: 'a.sharma@spit.ac.in', courses: 'DBMS, Operating Systems, Data Structures', free_place: 'office_desk', free_location: 'Staff room, 2nd floor' },
  { id: 2, name: 'Prof. R. Kulkarni', email: 'r.kulkarni@spit.ac.in', courses: 'Computer Networks, Cloud Computing, Web Technologies', free_place: 'classroom', free_location: 'Room 101' },
  { id: 3, name: 'Dr. S. Deshmukh', email: 's.deshmukh@spit.ac.in', courses: 'Algorithms, Discrete Math, Theory of Computation', free_place: 'office_desk', free_location: 'Cabin 204, 2nd floor' },
  { id: 4, name: 'Prof. M. Joshi', email: 'm.joshi@spit.ac.in', courses: 'Machine Learning, Deep Learning, Neural Networks', free_place: 'office_desk', free_location: 'AI Faculty Bay, 4th floor' },
  { id: 5, name: 'Dr. P. Nair', email: 'p.nair@spit.ac.in', courses: 'Digital Signal Processing, VLSI Design, Embedded Systems', free_place: 'office_desk', free_location: 'EXTC Staff room, 3rd floor' },
  { id: 6, name: 'Prof. V. Patil', email: 'v.patil@spit.ac.in', courses: 'Software Engineering, DevOps, Distributed Systems', free_place: 'classroom', free_location: 'Room 302' },
  { id: 7, name: 'Dr. N. Gokhale', email: 'n.gokhale@spit.ac.in', courses: 'Data Mining, Big Data Analytics, Statistical Modeling', free_place: 'office_desk', free_location: 'Cabin 402, 4th floor' },
  { id: 8, name: 'Prof. K. Iyer', email: 'k.iyer@spit.ac.in', courses: 'Cyber Security, Cryptography, Information Assurance', free_place: 'office_desk', free_location: 'IT Staff room, 3rd floor' },
  { id: 9, name: 'Dr. T. Menon', email: 't.menon@spit.ac.in', courses: 'Computer Architecture, Microprocessors, IoT Systems', free_place: 'classroom', free_location: 'Room 004' },
  { id: 10, name: 'Prof. H. Verma', email: 'h.verma@spit.ac.in', courses: 'Natural Language Processing, Computer Vision, AI Ethics', free_place: 'office_desk', free_location: 'Research Wing, 5th floor' },
  { id: 11, name: 'Dr. R. Chavan', email: 'r.chavan@spit.ac.in', courses: 'Object Oriented Programming, Python, Enterprise Java', free_place: 'office_desk', free_location: 'MCA Faculty room, 2nd floor' },
  { id: 12, name: 'Prof. D. Sawant', email: 'd.sawant@spit.ac.in', courses: 'Linear Algebra, Probability, Optimization Techniques', free_place: 'classroom', free_location: 'Room 104' },
];

const CURRICULUM = {
  MCA: {
    theory: [
      'Data Structures', 'Database Management Systems', 'Operating Systems', 'Computer Networks',
      'Web Technologies', 'Enterprise Java', 'Cloud Architecture', 'Software Testing',
      'Distributed Computing', 'Machine Learning Foundations', 'Mobile App Development', 'IT Project Management',
    ],
    labs: [
      'Data Structures Lab', 'DBMS Lab', 'Web Tech Lab', 'Java Programming Lab',
      'Cloud & DevOps Lab', 'Linux Systems Lab', 'Mobile App Lab', 'Software Testing Lab',
    ],
    facultyIdx: [0, 1, 2, 5, 7, 10],
  },
  'Computer Engineering': {
    theory: [
      'Engineering Mathematics', 'Data Structures & Algorithms', 'Digital Logic Design', 'Computer Organization',
      'Operating Systems', 'Database Systems', 'Theory of Computation', 'Compiler Design',
      'Computer Networks', 'Software Engineering', 'System Security', 'Distributed Systems',
    ],
    labs: [
      'DSA Lab', 'Digital Hardware Lab', 'OS & Linux Lab', 'DBMS Lab',
      'Networks Lab', 'Compiler Lab', 'System Security Lab', 'Capstone Project Lab',
    ],
    facultyIdx: [0, 1, 2, 5, 8, 11],
  },
  'Information Technology': {
    theory: [
      'Discrete Mathematics', 'Object Oriented Programming', 'Web Systems', 'Database Engineering',
      'Computer Networks', 'Information Security', 'Cloud Computing', 'Software Architecture',
      'Human Computer Interaction', 'DevOps Practices', 'Enterprise Analytics', 'Agile Systems',
    ],
    labs: [
      'OOP & Python Lab', 'Web Tech Lab', 'DBMS Lab', 'Networks Lab',
      'Cyber Security Lab', 'Cloud Lab', 'Software Engg Lab', 'UI/UX Prototyping Lab',
    ],
    facultyIdx: [1, 5, 6, 7, 10, 11],
  },
  'Electronics & Telecom': {
    theory: [
      'Circuit Theory', 'Electronic Devices', 'Signals & Systems', 'Digital Electronics',
      'Microprocessors & Controllers', 'Analog Communication', 'Digital Signal Processing', 'VLSI Design',
      'Embedded Systems', 'Wireless Networks', 'RF & Microwave Engg', 'IoT Architectures',
    ],
    labs: [
      'Basic Electronics Lab', 'Digital Logic Lab', 'Microprocessor Lab', 'DSP Lab',
      'VLSI Design Lab', 'Embedded Systems Lab', 'IoT Hardware Lab', 'Communication Lab',
    ],
    facultyIdx: [1, 4, 8, 9, 11, 0],
  },
  'Data Science': {
    theory: [
      'Linear Algebra & Calculus', 'Probability & Statistics', 'Python for Data Science', 'Database Systems',
      'Data Mining', 'Statistical Inference', 'Big Data Analytics', 'Data Visualization',
      'Time Series Forecasting', 'Applied Machine Learning', 'Cloud Data Warehousing', 'Responsible Data Engg',
    ],
    labs: [
      'Python Data Lab', 'Statistical Computing Lab', 'DBMS & SQL Lab', 'Data Mining Lab',
      'Big Data Hadoop Lab', 'Visualization Lab', 'Applied ML Lab', 'Analytics Capstone Lab',
    ],
    facultyIdx: [0, 3, 6, 9, 10, 11],
  },
  'AI & ML': {
    theory: [
      'Foundations of AI', 'Linear Algebra for ML', 'Probability & Optimization', 'Python & Algorithms',
      'Machine Learning', 'Deep Learning', 'Natural Language Processing', 'Computer Vision',
      'Reinforcement Learning', 'Generative AI Systems', 'MLOps & Deployment', 'AI Ethics & Safety',
    ],
    labs: [
      'AI Foundations Lab', 'ML Modeling Lab', 'Deep Learning Lab', 'NLP Lab',
      'Computer Vision Lab', 'RL Simulation Lab', 'MLOps Pipeline Lab', 'AI Research Lab',
    ],
    facultyIdx: [2, 3, 6, 9, 10, 11],
  },
};

function buildCatalog() {
  const floors = FLOORS.map((f) => ({ ...f }));
  const rooms = [];
  const classrooms = [];
  const labs = [];
  let roomId = 1;

  floors.forEach((f, fIdx) => {
    for (let i = 1; i <= 8; i++) {
      const r = {
        id: roomId++,
        floor_id: f.id,
        name: `Room ${f.level}0${i}`,
        room_type: 'classroom',
      };
      rooms.push(r);
      classrooms.push(r);
    }
    FLOOR_LAB_NAMES[fIdx].forEach((labName) => {
      const r = {
        id: roomId++,
        floor_id: f.id,
        name: labName,
        room_type: 'lab',
      };
      rooms.push(r);
      labs.push(r);
    });
  });

  const users = TEACHERS.map((t) => ({
    id: t.id,
    name: t.name,
    email: t.email,
    role: 'teacher',
    created_by: null,
    created_at: new Date(),
  }));

  let nextUserId = TEACHERS.length + 1;
  const adminUser = {
    id: nextUserId++,
    name: 'Campus Admin',
    email: 'admin@spit.ac.in',
    role: 'admin',
    created_by: null,
    created_at: new Date(),
  };
  const student1 = {
    id: nextUserId++,
    name: 'Aarav Mehta',
    email: 'student.demo@spit.ac.in',
    role: 'student',
    created_by: null,
    created_at: new Date(),
  };
  const student2 = {
    id: nextUserId++,
    name: 'Priya Patel',
    email: 'priya.patel@spit.ac.in',
    role: 'student',
    created_by: null,
    created_at: new Date(),
  };
  users.push(adminUser, student1, student2);

  const teacher_profile = TEACHERS.map((t) => ({
    user_id: t.id,
    courses: t.courses,
    free_place: t.free_place,
    free_location: t.free_location,
  }));

  const student_profile = [
    { user_id: student1.id, semester: 1, course: 'MCA', batch: 'A1' },
    { user_id: student2.id, semester: 3, course: 'Computer Engineering', batch: 'B1' },
  ];

  const batches = [];
  const batchMeta = [];
  let batchId = 1;
  COURSES.forEach((course, cIdx) => {
    SEMESTERS.forEach((semester, sIdx) => {
      BATCHES.forEach((name, bIdx) => {
        const id = batchId++;
        batches.push({ id, name, semester, course });
        batchMeta.push({ id, course, semester, name, cIdx, sIdx, bIdx });
      });
    });
  });

  // Partition 288 batches into 6 waves of 48 batches each.
  // Bijection: idx = 0..287 -> k = floor(idx / 6) in 0..47, w = (idx + k) % 6 in 0..5.
  const waveBuckets = Array.from({ length: 6 }, () => []);
  batchMeta.forEach((bm, idx) => {
    const k = Math.floor(idx / 6);
    const w = (idx + k) % 6;
    waveBuckets[w][k] = bm;
  });

  const timetable = [];
  let ttId = 1;
  const waveSlotCount = [0, 0, 0, 0, 0, 0];

  // Iterate over all 60 weekly slots (Monday..Saturday, 8 AM..5 PM).
  // At each (day, slot), schedule 1 wave of 48 batches: 32 in classrooms + 16 in labs.
  for (let d = 0; d < 6; d++) {
    const day = d + 1;
    for (let t = 0; t < 10; t++) {
      const time_slot = 8 + t;
      const w = (d + t) % 6;
      const j = waveSlotCount[w]++;

      for (let k = 0; k < 48; k++) {
        const bm = waveBuckets[w][k];
        const pos = (k + j * 5) % 48;
        const curr = CURRICULUM[bm.course];
        const facIdx = curr.facultyIdx[(bm.sIdx + j) % curr.facultyIdx.length];
        const faculty = TEACHERS[facIdx].name;

        let room;
        let subject;
        if (pos < 32) {
          room = classrooms[(pos + d * 7 + t) % 48];
          const tList = curr.theory;
          subject = tList[(bm.sIdx * 3 + j) % tList.length];
        } else {
          const lIdx = pos - 32;
          room = labs[(lIdx + d * 5 + t) % 24];
          const lList = curr.labs;
          subject = lList[(bm.sIdx * 2 + j) % lList.length];
        }

        timetable.push({
          id: ttId++,
          batch_id: bm.id,
          room_id: room.id,
          day,
          time_slot,
          subject,
          faculty,
        });
      }
    }
  }

  return {
    floors,
    rooms,
    users,
    teacher_profile,
    student_profile,
    batches,
    timetable,
    seq: {
      users: users.length + 1,
      floors: floors.length + 1,
      rooms: rooms.length + 1,
      batches: batches.length + 1,
      timetable: timetable.length + 1,
    },
  };
}

module.exports = { buildCatalog, COURSES, BATCHES, SEMESTERS };
