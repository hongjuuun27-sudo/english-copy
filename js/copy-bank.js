// Built-in 필사 passages (work with no API key). Every one passes checkPassage()
// (see tests/unit/copy.test.js). Deterministic ids so devices converge.

const D = (title, text, expressions) => ({ kind: 'dialogue', title, text, expressions });
const L = (title, questionKo, text, expressions) => ({ kind: 'logic', title, questionKo, text, expressions });

const DIALOGUE = [
  D('공항 체크인',
    'At the airport, I went to the check-in counter with my big suitcase. I said to the agent, "I\'d like a window seat, if possible." She smiled and asked me to put my bag on the scale. Then I asked, "Could you tell me where Gate 12 is?" She pointed to the left and said it was a ten-minute walk. I thanked her and had a coffee before boarding.',
    ["I'd like a window seat, if possible.", 'Could you tell me where Gate 12 is?']),
  D('호텔 이른 체크인',
    'When I arrived at the hotel, the lobby was quiet and very clean. I told the clerk, "Hi, I have a reservation under the name Kim." It was only noon, so I asked, "Is it okay if I check in early?" She said my room was ready, and she gave me two keys. I also asked, "Could you call a taxi for me at seven tomorrow?" She wrote it down and wished me a pleasant stay.',
    ['I have a reservation under the name Kim.', 'Is it okay if I check in early?']),
  D('식당에서 주문하기',
    'My friend and I found a small Italian restaurant near our hotel. The waiter brought the menus and asked if we were ready to order. I said, "I\'d like the mushroom pasta and a glass of orange juice." My friend asked, "Could you make the pizza without onions, please?" The food came quickly, and everything tasted fresh and warm. Before we left, I asked, "Can we pay separately?"',
    ["I'd like the mushroom pasta", 'Can we pay separately?']),
  D('길 묻기',
    'On my second day in London, I got lost near a busy station. I stopped a woman and said, "Excuse me, could you help me?" I showed her my map and asked, "How do I get to the museum?" She said, "Go straight for two blocks and turn right at the bank." I asked her to say it again slowly, and she kindly did. Ten minutes later, I was standing in front of the museum.',
    ['Excuse me, could you help me?', 'How do I get to the museum?']),
  D('렌터카 빌리기',
    'In Jeju, I rented a small car for three days. At the counter, I said, "I\'d like a car with GPS in English." The staff member checked my license and showed me the car outside. I asked, "Is it okay if I return it at the airport?" He said that was fine, but I had to fill the tank first. Driving along the coast was the best part of my trip.',
    ["I'd like a car with GPS in English.", 'Is it okay if I return it at the airport?']),
  D('기내 스몰토크',
    'On the flight to Vancouver, I sat next to a friendly older man. He asked me, "Is this your first time visiting Canada?" I said yes and told him I was going to visit my cousin. Then I asked, "Would you recommend any good places to eat?" He wrote down the name of a seafood restaurant on a napkin. We talked about food and travel until the plane landed.',
    ['Is this your first time visiting Canada?', 'Would you recommend any good places to eat?']),
];

const LOGIC = [
  L('혼자 여행 vs 친구와 여행', '혼자 여행하는 것과 친구와 여행하는 것 중 어느 쪽이 더 좋을까요?',
    'Is it better to travel alone or with friends? I think traveling with friends is better because you can share both the fun and the costs. For example, last year I went to Busan with two friends, and we split the hotel and taxi fares. We also laughed a lot when things went wrong, like when we missed our train. Some people might say that traveling alone gives you more freedom, and that is true. Overall, I still prefer traveling with friends because the memories feel bigger when we share them.',
    ['I think ... because ...', 'Some people might say that ..., and that is true.']),
  L('재택근무 vs 사무실', '집에서 일하는 것과 사무실에서 일하는 것 중 어느 쪽이 좋나요?',
    'Do you prefer working from home or at the office? In my opinion, working from home is better for me because I save a lot of time. For example, my commute used to take over an hour each way, and now I use that time to exercise. Some people might say that it is hard to focus at home, and sometimes I agree. On busy days, I just go to a quiet cafe for a few hours. Overall, I think working from home gives me a healthier and calmer life.',
    ['In my opinion, ... is better for me because ...', 'my commute used to take over an hour']),
  L('하루 한 번 휴대폰 쉬기', '매일 휴대폰을 잠시 내려놓는 시간을 가져야 할까요?',
    'Should people take a break from their phones every day? I think a short daily break from your phone is a good idea because it helps you rest your mind. For example, I leave my phone in the living room for one hour before bed. Since I started doing this, I fall asleep faster and read more books. Some people might say they need their phones for work or emergencies, and that makes sense. Overall, even a small break can make a big difference, so I recommend trying it.',
    ['Since I started doing this, ...', 'even a small break can make a big difference']),
  L('집에서 요리하기', '집에서 요리하는 법을 배울 가치가 있을까요?',
    'Is it worth learning to cook at home? I think it is worth it because home cooking is cheaper and usually healthier. For example, when I started cooking simple dinners, I saved almost half of my food budget. I also enjoy trying new recipes with my family on the weekends. Some people might say that cooking takes too much time after a long day at work. Overall, I think starting with a few easy meals makes cooking fun instead of stressful.',
    ['I think it is worth it because ...', 'instead of stressful']),
  L('여행 계획 세우기', '여행의 모든 일정을 미리 꼼꼼히 계획하는 게 좋을까요?',
    'Is it better to plan every detail of a trip? I don\'t think so, because a little free time makes a trip more exciting. For example, on my trip to Osaka, I had no plans for one afternoon and found a wonderful small market. It became my favorite memory of the whole trip. Some people might say that planning saves time and money, and they are partly right. Overall, I like to plan the main things and leave some time open.',
    ["I don't think so, because ...", 'they are partly right']),
  L('온라인으로 기술 배우기', '새 기술을 온라인으로 배우는 건 좋은 방법일까요?',
    'Is it a good idea to learn a new skill online? I think online learning is a great choice because you can study at your own pace. For example, I learned basic photo editing from free videos after work. When I didn\'t understand something, I just watched that part again. Some people might say that it is easy to give up without a teacher, and I understand that. Overall, I believe online learning works well if you set a small goal every week.',
    ['you can study at your own pace', 'Some people might say that ..., and I understand that.']),
];

const withIds = (list, tag) => list.map((p, i) => ({
  ...p,
  id: `ps_bank_${tag}${String(i + 1).padStart(2, '0')}`,
  source: 'bank',
  ...(p.kind === 'logic' ? { question: p.text.slice(0, p.text.indexOf('?') + 1) } : {}),
}));

export const BANK_PASSAGES = [...withIds(DIALOGUE, 'd'), ...withIds(LOGIC, 'l')];
export const BANK_BY_ID = Object.fromEntries(BANK_PASSAGES.map((p) => [p.id, p]));
