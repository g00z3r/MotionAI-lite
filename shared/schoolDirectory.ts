import type { LmsProvider } from './integrations';

export type SchoolRegion = 'Ontario' | 'Canada' | 'Great Lakes' | 'United States';

export interface SchoolEntry {
  name: string;
  signIn: string;
  provider: LmsProvider;
  region: SchoolRegion;
  location: string;
  aliases?: readonly string[];
}

export const schoolDirectory: readonly SchoolEntry[] = [
  // =========================================================================
  // ONTARIO UNIVERSITIES (All public & major degree-granting universities)
  // =========================================================================
  { name: 'Algoma University', signIn: 'https://moodle.algomau.ca/', provider: 'moodle', region: 'Ontario', location: 'Sault Ste. Marie, ON', aliases: ['AlgomaU'] },
  { name: 'Brock University', signIn: 'https://brightspace.brocku.ca/', provider: 'brightspace', region: 'Ontario', location: 'St. Catharines, ON', aliases: ['Brock', 'BrockU'] },
  { name: 'Carleton University', signIn: 'https://brightspace.carleton.ca/', provider: 'brightspace', region: 'Ontario', location: 'Ottawa, ON', aliases: ['Carleton', 'CU'] },
  { name: 'Lakehead University', signIn: 'https://mycourselink.lakeheadu.ca/', provider: 'brightspace', region: 'Ontario', location: 'Thunder Bay, ON', aliases: ['Lakehead', 'LU'] },
  { name: 'Laurentian University', signIn: 'https://d2l.laurentian.ca/', provider: 'brightspace', region: 'Ontario', location: 'Sudbury, ON', aliases: ['Laurentian', 'Université Laurentienne'] },
  { name: 'McMaster University', signIn: 'https://avenue.mcmaster.ca/', provider: 'brightspace', region: 'Ontario', location: 'Hamilton, ON', aliases: ['Mac', 'Avenue to Learn', 'A2L'] },
  { name: 'Nipissing University', signIn: 'https://learn.nipissingu.ca/', provider: 'blackboard', region: 'Ontario', location: 'North Bay, ON', aliases: ['Nipissing'] },
  { name: 'NOSM University', signIn: 'https://moodle.nosm.ca/', provider: 'moodle', region: 'Ontario', location: 'Sudbury / Thunder Bay, ON', aliases: ['Northern Ontario School of Medicine'] },
  { name: 'OCAD University', signIn: 'https://canvas.ocadu.ca/', provider: 'canvas', region: 'Ontario', location: 'Toronto, ON', aliases: ['OCAD', 'OCADU'] },
  { name: 'Ontario Tech University', signIn: 'https://learn.ontariotechu.ca/', provider: 'canvas', region: 'Ontario', location: 'Oshawa, ON', aliases: ['UOIT', 'OntarioTech'] },
  { name: "Queen's University", signIn: 'https://onq.queensu.ca/', provider: 'brightspace', region: 'Ontario', location: 'Kingston, ON', aliases: ['Queens', 'onQ'] },
  { name: 'Redeemer University', signIn: 'https://moodle.redeemer.ca/', provider: 'moodle', region: 'Ontario', location: 'Ancaster, ON', aliases: ['Redeemer'] },
  { name: 'Royal Military College of Canada', signIn: 'https://moodle.rmc.ca/', provider: 'moodle', region: 'Ontario', location: 'Kingston, ON', aliases: ['RMC', 'RMCC'] },
  { name: 'Toronto Metropolitan University', signIn: 'https://courses.torontomu.ca/', provider: 'brightspace', region: 'Ontario', location: 'Toronto, ON', aliases: ['TMU', 'Ryerson'] },
  { name: 'Trent University', signIn: 'https://trentu.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Peterborough, ON', aliases: ['Trent'] },
  { name: 'Tyndale University', signIn: 'https://classes.tyndale.ca/', provider: 'moodle', region: 'Ontario', location: 'Toronto, ON', aliases: ['Tyndale'] },
  { name: 'Université de Hearst', signIn: 'https://moodle.uhearst.ca/', provider: 'moodle', region: 'Ontario', location: 'Hearst, ON', aliases: ['Hearst'] },
  { name: "Université de l'Ontario français", signIn: 'https://moodle.uontario.ca/', provider: 'moodle', region: 'Ontario', location: 'Toronto, ON', aliases: ['UOF'] },
  { name: 'University of Guelph', signIn: 'https://courselink.uoguelph.ca/', provider: 'brightspace', region: 'Ontario', location: 'Guelph, ON', aliases: ['Guelph', 'UofG', 'UoG', 'CourseLink'] },
  { name: 'University of Ottawa', signIn: 'https://uottawa.brightspace.com/', provider: 'brightspace', region: 'Ontario', location: 'Ottawa, ON', aliases: ['uOttawa', 'OttawaU', 'Université d\'Ottawa'] },
  { name: 'University of Toronto', signIn: 'https://q.utoronto.ca/', provider: 'canvas', region: 'Ontario', location: 'Toronto, ON', aliases: ['UofT', 'U of T', 'UTSG', 'UTM', 'UTSC', 'Quercus'] },
  { name: 'University of Waterloo', signIn: 'https://learn.uwaterloo.ca/', provider: 'brightspace', region: 'Ontario', location: 'Waterloo, ON', aliases: ['UW', 'Waterloo', 'LEARN'] },
  { name: 'University of Windsor', signIn: 'https://brightspace.uwindsor.ca/', provider: 'brightspace', region: 'Ontario', location: 'Windsor, ON', aliases: ['UWindsor', 'Windsor'] },
  { name: 'Western University', signIn: 'https://westernu.brightspace.com/', provider: 'brightspace', region: 'Ontario', location: 'London, ON', aliases: ['UWO', 'Western', 'OWL'] },
  { name: 'Wilfrid Laurier University', signIn: 'https://mylearningspace.wlu.ca/', provider: 'brightspace', region: 'Ontario', location: 'Waterloo, ON', aliases: ['WLU', 'Laurier', 'MyLearningSpace'] },
  { name: 'York University', signIn: 'https://eclass.yorku.ca/', provider: 'moodle', region: 'Ontario', location: 'Toronto, ON', aliases: ['York', 'YorkU', 'eClass'] },

  // ONTARIO COLLEGES & POLYTECHNICS
  { name: 'Algonquin College', signIn: 'https://brightspace.algonquincollege.com/', provider: 'brightspace', region: 'Ontario', location: 'Ottawa, ON', aliases: ['Algonquin'] },
  { name: 'Cambrian College', signIn: 'https://moodle.cambriancollege.ca/', provider: 'moodle', region: 'Ontario', location: 'Sudbury, ON' },
  { name: 'Canadore College', signIn: 'https://ilearn.canadorecollege.ca/', provider: 'brightspace', region: 'Ontario', location: 'North Bay, ON' },
  { name: 'Centennial College', signIn: 'https://e.centennialcollege.ca/', provider: 'brightspace', region: 'Ontario', location: 'Toronto, ON', aliases: ['eCentennial'] },
  { name: 'Conestoga College', signIn: 'https://conestoga.desire2learn.com/', provider: 'brightspace', region: 'Ontario', location: 'Kitchener, ON', aliases: ['eConestoga'] },
  { name: 'Confederation College', signIn: 'https://confederation.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Thunder Bay, ON' },
  { name: 'Durham College', signIn: 'https://durhamcollege.desire2learn.com/', provider: 'brightspace', region: 'Ontario', location: 'Oshawa, ON', aliases: ['DC Connect'] },
  { name: 'Fanshawe College', signIn: 'https://www.fanshaweonline.ca/', provider: 'brightspace', region: 'Ontario', location: 'London, ON', aliases: ['FOL', 'FanshaweOnline'] },
  { name: 'Fleming College', signIn: 'https://fleming.desire2learn.com/', provider: 'brightspace', region: 'Ontario', location: 'Peterborough, ON' },
  { name: 'George Brown College', signIn: 'https://brightspace.georgebrown.ca/', provider: 'brightspace', region: 'Ontario', location: 'Toronto, ON', aliases: ['GBC'] },
  { name: 'Georgian College', signIn: 'https://georgiancollege.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Barrie, ON' },
  { name: 'Humber Polytechnic', signIn: 'https://learn.humber.ca/', provider: 'blackboard', region: 'Ontario', location: 'Toronto, ON', aliases: ['Humber College'] },
  { name: 'La Cité collégiale', signIn: 'https://ecampus.collegelacite.ca/', provider: 'brightspace', region: 'Ontario', location: 'Ottawa, ON' },
  { name: 'Lambton College', signIn: 'https://moodle.lambtoncollege.ca/', provider: 'moodle', region: 'Ontario', location: 'Sarnia, ON' },
  { name: 'Loyalist College', signIn: 'https://loyalistcollege.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Belleville, ON' },
  { name: 'Mohawk College', signIn: 'https://mycanvas.mohawkcollege.ca/', provider: 'canvas', region: 'Ontario', location: 'Hamilton, ON', aliases: ['Mohawk', 'MyCanvas'] },
  { name: 'Niagara College', signIn: 'https://niagaracollege.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Welland, ON' },
  { name: 'Northern College', signIn: 'https://northerncollege.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Timmins, ON' },
  { name: 'Sault College', signIn: 'https://lms.saultcollege.ca/', provider: 'brightspace', region: 'Ontario', location: 'Sault Ste. Marie, ON' },
  { name: 'Seneca Polytechnic', signIn: 'https://learn.senecapolytechnic.ca/', provider: 'blackboard', region: 'Ontario', location: 'Toronto, ON', aliases: ['Seneca College'] },
  { name: 'Sheridan College', signIn: 'https://slate.sheridancollege.ca/', provider: 'brightspace', region: 'Ontario', location: 'Oakville, ON', aliases: ['SLATE'] },
  { name: 'St. Clair College', signIn: 'https://blackboard.stclaircollege.ca/', provider: 'blackboard', region: 'Ontario', location: 'Windsor, ON' },
  { name: 'St. Lawrence College', signIn: 'https://slc.blackboard.com/', provider: 'blackboard', region: 'Ontario', location: 'Kingston, ON', aliases: ['SLC'] },

  // =========================================================================
  // REST OF CANADA (All Canadian Universities across all provinces/territories)
  // =========================================================================
  // British Columbia
  { name: 'University of British Columbia', signIn: 'https://canvas.ubc.ca/', provider: 'canvas', region: 'Canada', location: 'Vancouver / Kelowna, BC', aliases: ['UBC', 'UBCO'] },
  { name: 'Simon Fraser University', signIn: 'https://canvas.sfu.ca/', provider: 'canvas', region: 'Canada', location: 'Burnaby, BC', aliases: ['SFU'] },
  { name: 'University of Victoria', signIn: 'https://bright.uvic.ca/', provider: 'brightspace', region: 'Canada', location: 'Victoria, BC', aliases: ['UVic'] },
  { name: 'University of Northern British Columbia', signIn: 'https://learn.unbc.ca/', provider: 'moodle', region: 'Canada', location: 'Prince George, BC', aliases: ['UNBC'] },
  { name: 'Thompson Rivers University', signIn: 'https://moodle.tru.ca/', provider: 'moodle', region: 'Canada', location: 'Kamloops, BC', aliases: ['TRU'] },
  { name: 'Vancouver Island University', signIn: 'https://viulms.viu.ca/', provider: 'brightspace', region: 'Canada', location: 'Nanaimo, BC', aliases: ['VIU'] },
  { name: 'Kwantlen Polytechnic University', signIn: 'https://courses.kpu.ca/', provider: 'moodle', region: 'Canada', location: 'Surrey, BC', aliases: ['KPU'] },
  { name: 'Capilano University', signIn: 'https://elearn.capu.ca/', provider: 'moodle', region: 'Canada', location: 'North Vancouver, BC', aliases: ['CapU'] },
  { name: 'University of the Fraser Valley', signIn: 'https://myclass.ufv.ca/', provider: 'blackboard', region: 'Canada', location: 'Abbotsford, BC', aliases: ['UFV'] },
  { name: 'Royal Roads University', signIn: 'https://moodle.royalroads.ca/', provider: 'moodle', region: 'Canada', location: 'Victoria, BC', aliases: ['RRU'] },
  { name: 'Emily Carr University of Art + Design', signIn: 'https://moodle.ecuad.ca/', provider: 'moodle', region: 'Canada', location: 'Vancouver, BC', aliases: ['ECUAD'] },
  { name: 'Trinity Western University', signIn: 'https://learn.twu.ca/', provider: 'moodle', region: 'Canada', location: 'Langley, BC', aliases: ['TWU'] },
  { name: 'British Columbia Institute of Technology', signIn: 'https://learn.bcit.ca/', provider: 'brightspace', region: 'Canada', location: 'Burnaby, BC', aliases: ['BCIT'] },
  { name: 'University Canada West', signIn: 'https://myucwest.ca/', provider: 'moodle', region: 'Canada', location: 'Vancouver, BC', aliases: ['UCW'] },

  // Alberta
  { name: 'University of Alberta', signIn: 'https://canvas.ualberta.ca/', provider: 'canvas', region: 'Canada', location: 'Edmonton, AB', aliases: ['UofA', 'UAlberta'] },
  { name: 'University of Calgary', signIn: 'https://d2l.ucalgary.ca/', provider: 'brightspace', region: 'Canada', location: 'Calgary, AB', aliases: ['UCalgary', 'UofC'] },
  { name: 'University of Lethbridge', signIn: 'https://moodle.uleth.ca/', provider: 'moodle', region: 'Canada', location: 'Lethbridge, AB', aliases: ['ULeth', 'ULethbridge'] },
  { name: 'MacEwan University', signIn: 'https://meskanas.macewan.ca/', provider: 'moodle', region: 'Canada', location: 'Edmonton, AB', aliases: ['MacEwan', 'mēskanâs'] },
  { name: 'Mount Royal University', signIn: 'https://learn.mru.ca/', provider: 'brightspace', region: 'Canada', location: 'Calgary, AB', aliases: ['MRU'] },
  { name: 'Athabasca University', signIn: 'https://moodle.athabascau.ca/', provider: 'moodle', region: 'Canada', location: 'Athabasca, AB', aliases: ['AU'] },
  { name: 'Concordia University of Edmonton', signIn: 'https://moodle.concordia.ab.ca/', provider: 'moodle', region: 'Canada', location: 'Edmonton, AB', aliases: ['CUE'] },
  { name: "St. Mary's University (Calgary)", signIn: 'https://moodle.stmu.ca/', provider: 'moodle', region: 'Canada', location: 'Calgary, AB', aliases: ['StMU'] },
  { name: 'Ambrose University', signIn: 'https://moodle.ambrose.edu/', provider: 'moodle', region: 'Canada', location: 'Calgary, AB' },
  { name: 'Burman University', signIn: 'https://moodle.burmanu.ca/', provider: 'moodle', region: 'Canada', location: 'Lacombe, AB' },
  { name: 'NAIT (Northern Alberta Institute of Technology)', signIn: 'https://moodle.nait.ca/', provider: 'moodle', region: 'Canada', location: 'Edmonton, AB', aliases: ['NAIT'] },
  { name: 'SAIT (Southern Alberta Institute of Technology)', signIn: 'https://learn.sait.ca/', provider: 'brightspace', region: 'Canada', location: 'Calgary, AB', aliases: ['SAIT'] },

  // Saskatchewan
  { name: 'University of Saskatchewan', signIn: 'https://canvas.usask.ca/', provider: 'canvas', region: 'Canada', location: 'Saskatoon, SK', aliases: ['USask'] },
  { name: 'University of Regina', signIn: 'https://urcourses.uregina.ca/', provider: 'moodle', region: 'Canada', location: 'Regina, SK', aliases: ['UofR', 'UR Courses'] },
  { name: 'First Nations University of Canada', signIn: 'https://urcourses.uregina.ca/', provider: 'moodle', region: 'Canada', location: 'Regina, SK', aliases: ['FNUniv'] },

  // Manitoba
  { name: 'University of Manitoba', signIn: 'https://universityofmanitoba.desire2learn.com/', provider: 'brightspace', region: 'Canada', location: 'Winnipeg, MB', aliases: ['UManitoba', 'UofM', 'UM Learn'] },
  { name: 'University of Winnipeg', signIn: 'https://nexus.uwinnipeg.ca/', provider: 'brightspace', region: 'Canada', location: 'Winnipeg, MB', aliases: ['UWinnipeg', 'Nexus'] },
  { name: 'Brandon University', signIn: 'https://moodle.brandonu.ca/', provider: 'moodle', region: 'Canada', location: 'Brandon, MB', aliases: ['BU'] },
  { name: 'Canadian Mennonite University', signIn: 'https://moodle.cmu.ca/', provider: 'moodle', region: 'Canada', location: 'Winnipeg, MB', aliases: ['CMU'] },
  { name: 'Université de Saint-Boniface', signIn: 'https://moodle.ustboniface.ca/', provider: 'moodle', region: 'Canada', location: 'Winnipeg, MB', aliases: ['USB'] },

  // Quebec
  { name: 'McGill University', signIn: 'https://mycourses2.mcgill.ca/', provider: 'brightspace', region: 'Canada', location: 'Montreal, QC', aliases: ['McGill', 'myCourses'] },
  { name: 'Concordia University', signIn: 'https://moodle.concordia.ca/', provider: 'moodle', region: 'Canada', location: 'Montreal, QC', aliases: ['Concordia'] },
  { name: 'Université de Montréal', signIn: 'https://studium.umontreal.ca/', provider: 'moodle', region: 'Canada', location: 'Montreal, QC', aliases: ['UdeM', 'StudiUM'] },
  { name: 'Université du Québec à Montréal (UQAM)', signIn: 'https://moodle.uqam.ca/', provider: 'moodle', region: 'Canada', location: 'Montreal, QC', aliases: ['UQAM'] },
  { name: 'Université de Sherbrooke', signIn: 'https://moodle.usherbrooke.ca/', provider: 'moodle', region: 'Canada', location: 'Sherbrooke, QC', aliases: ['UdeS'] },
  { name: 'Polytechnique Montréal', signIn: 'https://moodle.polymtl.ca/', provider: 'moodle', region: 'Canada', location: 'Montreal, QC', aliases: ['PolyMTL'] },
  { name: 'École de technologie supérieure (ÉTS)', signIn: 'https://ena.etsmtl.ca/', provider: 'moodle', region: 'Canada', location: 'Montreal, QC', aliases: ['ETS', 'ÉTS'] },
  { name: "Bishop's University", signIn: 'https://moodle.ubishops.ca/', provider: 'moodle', region: 'Canada', location: 'Sherbrooke, QC', aliases: ['Bishops'] },
  { name: 'Université du Québec à Trois-Rivières (UQTR)', signIn: 'https://moodle.uqtr.ca/', provider: 'moodle', region: 'Canada', location: 'Trois-Rivières, QC', aliases: ['UQTR'] },
  { name: 'Université du Québec à Chicoutimi (UQAC)', signIn: 'https://moodle.uqac.ca/', provider: 'moodle', region: 'Canada', location: 'Saguenay, QC', aliases: ['UQAC'] },
  { name: 'Université du Québec à Rimouski (UQAR)', signIn: 'https://moodle.uqar.ca/', provider: 'moodle', region: 'Canada', location: 'Rimouski, QC', aliases: ['UQAR'] },
  { name: 'Université du Québec en Outaouais (UQO)', signIn: 'https://moodle.uqo.ca/', provider: 'moodle', region: 'Canada', location: 'Gatineau, QC', aliases: ['UQO'] },
  { name: 'Université du Québec en Abitibi-Témiscamingue (UQAT)', signIn: 'https://moodle.uqat.ca/', provider: 'moodle', region: 'Canada', location: 'Rouyn-Noranda, QC', aliases: ['UQAT'] },
  { name: 'INRS (Institut national de la recherche scientifique)', signIn: 'https://moodle.inrs.ca/', provider: 'moodle', region: 'Canada', location: 'Quebec City, QC', aliases: ['INRS'] },

  // Nova Scotia
  { name: 'Dalhousie University', signIn: 'https://dal.brightspace.com/', provider: 'brightspace', region: 'Canada', location: 'Halifax, NS', aliases: ['Dal'] },
  { name: "Saint Mary's University (Halifax)", signIn: 'https://smu.brightspace.com/', provider: 'brightspace', region: 'Canada', location: 'Halifax, NS', aliases: ['SMU'] },
  { name: 'Acadia University', signIn: 'https://acorn.acadiau.ca/', provider: 'moodle', region: 'Canada', location: 'Wolfville, NS', aliases: ['Acadia'] },
  { name: 'St. Francis Xavier University', signIn: 'https://moodle.stfx.ca/', provider: 'moodle', region: 'Canada', location: 'Antigonish, NS', aliases: ['StFX'] },
  { name: 'Mount Saint Vincent University', signIn: 'https://moodle.msvu.ca/', provider: 'moodle', region: 'Canada', location: 'Halifax, NS', aliases: ['MSVU'] },
  { name: 'Cape Breton University', signIn: 'https://moodle.cbu.ca/', provider: 'moodle', region: 'Canada', location: 'Sydney, NS', aliases: ['CBU'] },
  { name: 'NSCAD University', signIn: 'https://brightspace.nscad.ca/', provider: 'brightspace', region: 'Canada', location: 'Halifax, NS', aliases: ['NSCAD'] },
  { name: "University of King's College", signIn: 'https://dal.brightspace.com/', provider: 'brightspace', region: 'Canada', location: 'Halifax, NS', aliases: ['UKings'] },
  { name: 'Université Sainte-Anne', signIn: 'https://moodle.usainteanne.ca/', provider: 'moodle', region: 'Canada', location: 'Pointe-de-l\'Église, NS' },

  // New Brunswick, PEI, Newfoundland & Labrador, Yukon
  { name: 'University of New Brunswick', signIn: 'https://lms.unb.ca/', provider: 'brightspace', region: 'Canada', location: 'Fredericton / Saint John, NB', aliases: ['UNB'] },
  { name: 'Mount Allison University', signIn: 'https://moodle.mta.ca/', provider: 'moodle', region: 'Canada', location: 'Sackville, NB', aliases: ['MtA'] },
  { name: 'St. Thomas University', signIn: 'https://moodle.stu.ca/', provider: 'moodle', region: 'Canada', location: 'Fredericton, NB', aliases: ['STU'] },
  { name: 'Université de Moncton', signIn: 'https://clic.umoncton.ca/', provider: 'brightspace', region: 'Canada', location: 'Moncton, NB', aliases: ['UdeM Moncton', 'CLIC'] },
  { name: 'University of Prince Edward Island', signIn: 'https://moodle.upei.ca/', provider: 'moodle', region: 'Canada', location: 'Charlottetown, PE', aliases: ['UPEI'] },
  { name: 'Memorial University of Newfoundland', signIn: 'https://online.mun.ca/', provider: 'brightspace', region: 'Canada', location: "St. John's, NL", aliases: ['MUN', 'Memorial'] },
  { name: 'Yukon University', signIn: 'https://moodle.yukonu.ca/', provider: 'moodle', region: 'Canada', location: 'Whitehorse, YT', aliases: ['YukonU'] },

  // =========================================================================
  // GREAT LAKES REGION (MI, OH, NY, IL, IN, WI, MN, PA)
  // =========================================================================
  // Michigan
  { name: 'University of Michigan', signIn: 'https://umich.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Ann Arbor, MI', aliases: ['UMich', 'U of M'] },
  { name: 'Michigan State University', signIn: 'https://d2l.msu.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'East Lansing, MI', aliases: ['MSU'] },
  { name: 'Wayne State University', signIn: 'https://canvas.wayne.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Detroit, MI', aliases: ['WSU'] },
  { name: 'Western Michigan University', signIn: 'https://elearning.wmich.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Kalamazoo, MI', aliases: ['WMU'] },
  { name: 'Eastern Michigan University', signIn: 'https://canvas.emich.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Ypsilanti, MI', aliases: ['EMU'] },
  { name: 'Central Michigan University', signIn: 'https://blackboard.cmich.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Mount Pleasant, MI', aliases: ['CMU Michigan'] },
  { name: 'Grand Valley State University', signIn: 'https://mybb.gvsu.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Allendale, MI', aliases: ['GVSU'] },
  { name: 'Oakland University', signIn: 'https://moodle.oakland.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Rochester, MI' },
  { name: 'Michigan Technological University', signIn: 'https://mtu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Houghton, MI', aliases: ['Michigan Tech', 'MTU'] },
  { name: 'University of Michigan-Dearborn', signIn: 'https://umdearborn.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Dearborn, MI' },
  { name: 'University of Michigan-Flint', signIn: 'https://umflint.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Flint, MI' },
  { name: 'Northern Michigan University', signIn: 'https://educat.nmu.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Marquette, MI', aliases: ['NMU'] },
  { name: 'Ferris State University', signIn: 'https://ferris.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Big Rapids, MI' },

  // Ohio
  { name: 'The Ohio State University', signIn: 'https://osu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Columbus, OH', aliases: ['OSU', 'Ohio State', 'Carmen'] },
  { name: 'Case Western Reserve University', signIn: 'https://canvas.case.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Cleveland, OH', aliases: ['CWRU'] },
  { name: 'University of Cincinnati', signIn: 'https://uc.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Cincinnati, OH', aliases: ['UC'] },
  { name: 'Ohio University', signIn: 'https://ohio.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Athens, OH', aliases: ['OU'] },
  { name: 'Miami University (Ohio)', signIn: 'https://miamioh.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Oxford, OH', aliases: ['MiamiOH'] },
  { name: 'Kent State University', signIn: 'https://kent.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Kent, OH', aliases: ['KSU'] },
  { name: 'Bowling Green State University', signIn: 'https://bgsu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Bowling Green, OH', aliases: ['BGSU'] },
  { name: 'University of Toledo', signIn: 'https://blackboard.utdl.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Toledo, OH', aliases: ['UToledo'] },
  { name: 'University of Akron', signIn: 'https://brightspace.uakron.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Akron, OH', aliases: ['UAkron'] },
  { name: 'Cleveland State University', signIn: 'https://csuohio.blackboard.com/', provider: 'blackboard', region: 'Great Lakes', location: 'Cleveland, OH', aliases: ['CSU'] },
  { name: 'University of Dayton', signIn: 'https://udayton.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Dayton, OH' },
  { name: 'Wright State University', signIn: 'https://pilot.wright.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Dayton, OH' },
  { name: 'Xavier University', signIn: 'https://canvas.xavier.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Cincinnati, OH' },
  { name: 'Oberlin College', signIn: 'https://blackboard.oberlin.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Oberlin, OH' },

  // New York (Great Lakes & Statewide)
  { name: 'University at Buffalo (SUNY)', signIn: 'https://ublearns.buffalo.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Buffalo, NY', aliases: ['UB', 'SUNY Buffalo', 'UBlearns'] },
  { name: 'University of Rochester', signIn: 'https://learn.rochester.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Rochester, NY', aliases: ['URochester'] },
  { name: 'Rochester Institute of Technology', signIn: 'https://mycourses.rit.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Rochester, NY', aliases: ['RIT'] },
  { name: 'Cornell University', signIn: 'https://canvas.cornell.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Ithaca, NY', aliases: ['Cornell'] },
  { name: 'Syracuse University', signIn: 'https://blackboard.syr.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Syracuse, NY', aliases: ['Syracuse', 'SU'] },
  { name: 'Stony Brook University (SUNY)', signIn: 'https://mycourses.stonybrook.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Stony Brook, NY', aliases: ['SBU'] },
  { name: 'Binghamton University (SUNY)', signIn: 'https://brightspace.binghamton.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Binghamton, NY', aliases: ['Bing'] },
  { name: 'University at Albany (SUNY)', signIn: 'https://mylearning.suny.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Albany, NY', aliases: ['UAlbany'] },
  { name: 'New York University', signIn: 'https://brightspace.nyu.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'New York, NY', aliases: ['NYU'] },
  { name: 'Columbia University', signIn: 'https://courseworks2.columbia.edu/', provider: 'canvas', region: 'Great Lakes', location: 'New York, NY', aliases: ['Columbia', 'CourseWorks'] },
  { name: 'CUNY (City University of New York)', signIn: 'https://brightspace.cuny.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'New York, NY', aliases: ['CUNY', 'Hunter', 'Baruch', 'CCNY', 'Queens College', 'Brooklyn College'] },
  { name: 'Rensselaer Polytechnic Institute', signIn: 'https://lms.rpi.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Troy, NY', aliases: ['RPI'] },
  { name: 'Fordham University', signIn: 'https://fordham.blackboard.com/', provider: 'blackboard', region: 'Great Lakes', location: 'New York, NY' },
  { name: 'Clarkson University', signIn: 'https://moodle.clarkson.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Potsdam, NY' },
  { name: 'Colgate University', signIn: 'https://moodle.colgate.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Hamilton, NY' },
  { name: 'SUNY Oswego', signIn: 'https://mylearning.suny.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Oswego, NY' },
  { name: 'SUNY Geneseo', signIn: 'https://mylearning.suny.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Geneseo, NY' },
  { name: 'Buffalo State University (SUNY)', signIn: 'https://mylearning.suny.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Buffalo, NY' },

  // Illinois
  { name: 'University of Illinois Urbana-Champaign', signIn: 'https://canvas.illinois.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Urbana-Champaign, IL', aliases: ['UIUC', 'Illinois'] },
  { name: 'University of Chicago', signIn: 'https://canvas.uchicago.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Chicago, IL', aliases: ['UChicago'] },
  { name: 'Northwestern University', signIn: 'https://canvas.northwestern.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Evanston, IL', aliases: ['NU'] },
  { name: 'University of Illinois Chicago', signIn: 'https://uic.blackboard.com/', provider: 'blackboard', region: 'Great Lakes', location: 'Chicago, IL', aliases: ['UIC'] },
  { name: 'DePaul University', signIn: 'https://d2l.depaul.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Chicago, IL' },
  { name: 'Loyola University Chicago', signIn: 'https://sakai.luc.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'Chicago, IL', aliases: ['LUC'] },
  { name: 'Illinois Institute of Technology', signIn: 'https://iit.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Chicago, IL', aliases: ['IIT', 'Illinois Tech'] },
  { name: 'Illinois State University', signIn: 'https://canvas.illinoisstate.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Normal, IL', aliases: ['ISU'] },
  { name: 'Northern Illinois University', signIn: 'https://webcourses.niu.edu/', provider: 'blackboard', region: 'Great Lakes', location: 'DeKalb, IL', aliases: ['NIU'] },
  { name: 'Southern Illinois University', signIn: 'https://mycourses.siu.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Carbondale, IL', aliases: ['SIU'] },

  // Indiana
  { name: 'Purdue University', signIn: 'https://purdue.brightspace.com/', provider: 'brightspace', region: 'Great Lakes', location: 'West Lafayette, IN', aliases: ['Purdue'] },
  { name: 'Indiana University Bloomington', signIn: 'https://iu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Bloomington, IN', aliases: ['IU', 'IUB'] },
  { name: 'University of Notre Dame', signIn: 'https://canvas.nd.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Notre Dame, IN', aliases: ['Notre Dame', 'ND'] },
  { name: 'Ball State University', signIn: 'https://bsu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Muncie, IN', aliases: ['BSU'] },
  { name: 'Indiana State University', signIn: 'https://indstate.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Terre Haute, IN' },
  { name: 'Butler University', signIn: 'https://butler.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Indianapolis, IN' },
  { name: 'Rose-Hulman Institute of Technology', signIn: 'https://moodle.rose-hulman.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Terre Haute, IN' },

  // Wisconsin
  { name: 'University of Wisconsin-Madison', signIn: 'https://canvas.wisc.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Madison, WI', aliases: ['UW-Madison', 'UWMadison', 'Wisconsin'] },
  { name: 'University of Wisconsin-Milwaukee', signIn: 'https://uwm.edu/canvas/', provider: 'canvas', region: 'Great Lakes', location: 'Milwaukee, WI', aliases: ['UWM'] },
  { name: 'Marquette University', signIn: 'https://d2l.mu.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Milwaukee, WI' },
  { name: 'University of Wisconsin-La Crosse', signIn: 'https://uwlax.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'La Crosse, WI', aliases: ['UWL'] },
  { name: 'University of Wisconsin-Eau Claire', signIn: 'https://uwec.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Eau Claire, WI', aliases: ['UWEC'] },
  { name: 'University of Wisconsin-Green Bay', signIn: 'https://uwgb.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Green Bay, WI', aliases: ['UWGB'] },
  { name: 'University of Wisconsin-Whitewater', signIn: 'https://uww.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Whitewater, WI', aliases: ['UWW'] },

  // Minnesota
  { name: 'University of Minnesota Twin Cities', signIn: 'https://canvas.umn.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Minneapolis, MN', aliases: ['UMN', 'Minnesota'] },
  { name: 'University of Minnesota Duluth', signIn: 'https://canvas.umn.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Duluth, MN', aliases: ['UMD'] },
  { name: 'Minnesota State University, Mankato', signIn: 'https://mnsu.learn.minnstate.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'Mankato, MN', aliases: ['MNSU'] },
  { name: 'St. Cloud State University', signIn: 'https://stcloudstate.learn.minnstate.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'St. Cloud, MN', aliases: ['SCSU'] },
  { name: 'University of St. Thomas (Minnesota)', signIn: 'https://stthomas.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'St. Paul, MN' },
  { name: 'Carleton College', signIn: 'https://moodle.carleton.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Northfield, MN' },
  { name: 'Macalester College', signIn: 'https://moodle.macalester.edu/', provider: 'moodle', region: 'Great Lakes', location: 'St. Paul, MN' },

  // Pennsylvania
  { name: 'University of Pennsylvania', signIn: 'https://canvas.upenn.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Philadelphia, PA', aliases: ['UPenn', 'Penn'] },
  { name: 'Penn State University', signIn: 'https://psu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'University Park, PA', aliases: ['PSU', 'Pennsylvania State'] },
  { name: 'Carnegie Mellon University', signIn: 'https://canvas.cmu.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Pittsburgh, PA', aliases: ['CMU'] },
  { name: 'University of Pittsburgh', signIn: 'https://canvas.pitt.edu/', provider: 'canvas', region: 'Great Lakes', location: 'Pittsburgh, PA', aliases: ['Pitt'] },
  { name: 'Temple University', signIn: 'https://templeu.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Philadelphia, PA', aliases: ['Temple'] },
  { name: 'Drexel University', signIn: 'https://learn.dcollege.net/', provider: 'blackboard', region: 'Great Lakes', location: 'Philadelphia, PA' },
  { name: 'Lehigh University', signIn: 'https://coursesite.lehigh.edu/', provider: 'moodle', region: 'Great Lakes', location: 'Bethlehem, PA' },
  { name: 'Villanova University', signIn: 'https://villanova.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Villanova, PA' },
  { name: 'West Chester University', signIn: 'https://d2l.wcupa.edu/', provider: 'brightspace', region: 'Great Lakes', location: 'West Chester, PA', aliases: ['WCU'] },
  { name: 'Duquesne University', signIn: 'https://duq.instructure.com/', provider: 'canvas', region: 'Great Lakes', location: 'Pittsburgh, PA' },

  // =========================================================================
  // UNITED STATES (Major Flagship, R1, Ivy, UC/CSU, ACC, SEC, Big 12 & Private)
  // =========================================================================
  // Northeast (MA, CT, RI, NH, VT, ME, NJ, MD, DC, DE)
  { name: 'Harvard University', signIn: 'https://canvas.harvard.edu/', provider: 'canvas', region: 'United States', location: 'Cambridge, MA', aliases: ['Harvard'] },
  { name: 'Massachusetts Institute of Technology', signIn: 'https://canvas.mit.edu/', provider: 'canvas', region: 'United States', location: 'Cambridge, MA', aliases: ['MIT'] },
  { name: 'Boston University', signIn: 'https://learn.bu.edu/', provider: 'blackboard', region: 'United States', location: 'Boston, MA', aliases: ['BU'] },
  { name: 'Northeastern University', signIn: 'https://northeastern.instructure.com/', provider: 'canvas', region: 'United States', location: 'Boston, MA', aliases: ['NEU'] },
  { name: 'Boston College', signIn: 'https://bostoncollege.instructure.com/', provider: 'canvas', region: 'United States', location: 'Chestnut Hill, MA', aliases: ['BC'] },
  { name: 'Tufts University', signIn: 'https://canvas.tufts.edu/', provider: 'canvas', region: 'United States', location: 'Medford, MA', aliases: ['Tufts'] },
  { name: 'University of Massachusetts Amherst', signIn: 'https://umass.instructure.com/', provider: 'canvas', region: 'United States', location: 'Amherst, MA', aliases: ['UMass', 'UMass Amherst'] },
  { name: 'Brandeis University', signIn: 'https://moodle.brandeis.edu/', provider: 'moodle', region: 'United States', location: 'Waltham, MA' },
  { name: 'Worcester Polytechnic Institute', signIn: 'https://canvas.wpi.edu/', provider: 'canvas', region: 'United States', location: 'Worcester, MA', aliases: ['WPI'] },
  { name: 'Yale University', signIn: 'https://yale.instructure.com/', provider: 'canvas', region: 'United States', location: 'New Haven, CT', aliases: ['Yale'] },
  { name: 'University of Connecticut', signIn: 'https://lms.uconn.edu/', provider: 'blackboard', region: 'United States', location: 'Storrs, CT', aliases: ['UConn'] },
  { name: 'Brown University', signIn: 'https://canvas.brown.edu/', provider: 'canvas', region: 'United States', location: 'Providence, RI', aliases: ['Brown'] },
  { name: 'University of Rhode Island', signIn: 'https://brightspace.uri.edu/', provider: 'brightspace', region: 'United States', location: 'Kingston, RI', aliases: ['URI'] },
  { name: 'Dartmouth College', signIn: 'https://canvas.dartmouth.edu/', provider: 'canvas', region: 'United States', location: 'Hanover, NH', aliases: ['Dartmouth'] },
  { name: 'University of New Hampshire', signIn: 'https://mycourses.unh.edu/', provider: 'canvas', region: 'United States', location: 'Durham, NH', aliases: ['UNH'] },
  { name: 'University of Vermont', signIn: 'https://brightspace.uvm.edu/', provider: 'brightspace', region: 'United States', location: 'Burlington, VT', aliases: ['UVM'] },
  { name: 'University of Maine', signIn: 'https://courses.maine.edu/', provider: 'brightspace', region: 'United States', location: 'Orono, ME', aliases: ['UMaine'] },
  { name: 'Princeton University', signIn: 'https://princeton.instructure.com/', provider: 'canvas', region: 'United States', location: 'Princeton, NJ', aliases: ['Princeton'] },
  { name: 'Rutgers University', signIn: 'https://rutgers.instructure.com/', provider: 'canvas', region: 'United States', location: 'New Brunswick, NJ', aliases: ['Rutgers'] },
  { name: 'New Jersey Institute of Technology', signIn: 'https://njit.instructure.com/', provider: 'canvas', region: 'United States', location: 'Newark, NJ', aliases: ['NJIT'] },
  { name: 'Stevens Institute of Technology', signIn: 'https://sit.instructure.com/', provider: 'canvas', region: 'United States', location: 'Hoboken, NJ', aliases: ['Stevens'] },
  { name: 'Montclair State University', signIn: 'https://montclair.instructure.com/', provider: 'canvas', region: 'United States', location: 'Montclair, NJ' },
  { name: 'Johns Hopkins University', signIn: 'https://jhu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Baltimore, MD', aliases: ['JHU'] },
  { name: 'University of Maryland, College Park', signIn: 'https://umd.instructure.com/', provider: 'canvas', region: 'United States', location: 'College Park, MD', aliases: ['UMD', 'ELMS'] },
  { name: 'UMBC (University of Maryland, Baltimore County)', signIn: 'https://blackboard.umbc.edu/', provider: 'blackboard', region: 'United States', location: 'Baltimore, MD', aliases: ['UMBC'] },
  { name: 'Towson University', signIn: 'https://blackboard.towson.edu/', provider: 'blackboard', region: 'United States', location: 'Towson, MD' },
  { name: 'Georgetown University', signIn: 'https://georgetown.instructure.com/', provider: 'canvas', region: 'United States', location: 'Washington, DC' },
  { name: 'George Washington University', signIn: 'https://blackboard.gwu.edu/', provider: 'blackboard', region: 'United States', location: 'Washington, DC', aliases: ['GWU', 'GW'] },
  { name: 'American University', signIn: 'https://american.instructure.com/', provider: 'canvas', region: 'United States', location: 'Washington, DC' },
  { name: 'Howard University', signIn: 'https://howard.instructure.com/', provider: 'canvas', region: 'United States', location: 'Washington, DC' },
  { name: 'University of Delaware', signIn: 'https://udel.instructure.com/', provider: 'canvas', region: 'United States', location: 'Newark, DE', aliases: ['UDel'] },

  // South & Mid-Atlantic (VA, NC, SC, GA, FL, TN, KY, AL, MS, LA, AR, WV)
  { name: 'University of Virginia', signIn: 'https://canvas.its.virginia.edu/', provider: 'canvas', region: 'United States', location: 'Charlottesville, VA', aliases: ['UVA'] },
  { name: 'Virginia Tech', signIn: 'https://canvas.vt.edu/', provider: 'canvas', region: 'United States', location: 'Blacksburg, VA', aliases: ['VT'] },
  { name: 'George Mason University', signIn: 'https://canvas.gmu.edu/', provider: 'canvas', region: 'United States', location: 'Fairfax, VA', aliases: ['GMU'] },
  { name: 'Virginia Commonwealth University', signIn: 'https://vcu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Richmond, VA', aliases: ['VCU'] },
  { name: 'James Madison University', signIn: 'https://canvas.jmu.edu/', provider: 'canvas', region: 'United States', location: 'Harrisonburg, VA', aliases: ['JMU'] },
  { name: 'William & Mary', signIn: 'https://blackboard.wm.edu/', provider: 'blackboard', region: 'United States', location: 'Williamsburg, VA' },
  { name: 'Duke University', signIn: 'https://canvas.duke.edu/', provider: 'canvas', region: 'United States', location: 'Durham, NC', aliases: ['Duke'] },
  { name: 'University of North Carolina at Chapel Hill', signIn: 'https://uncch.instructure.com/', provider: 'canvas', region: 'United States', location: 'Chapel Hill, NC', aliases: ['UNC'] },
  { name: 'North Carolina State University', signIn: 'https://moodle-courses2526.wolfware.ncsu.edu/', provider: 'moodle', region: 'United States', location: 'Raleigh, NC', aliases: ['NC State', 'NCSU', 'WolfWare'] },
  { name: 'UNC Charlotte', signIn: 'https://uncc.instructure.com/', provider: 'canvas', region: 'United States', location: 'Charlotte, NC', aliases: ['UNCC'] },
  { name: 'Wake Forest University', signIn: 'https://canvas.wfu.edu/', provider: 'canvas', region: 'United States', location: 'Winston-Salem, NC', aliases: ['WFU'] },
  { name: 'University of South Carolina', signIn: 'https://blackboard.sc.edu/', provider: 'blackboard', region: 'United States', location: 'Columbia, SC', aliases: ['USC Columbia'] },
  { name: 'Clemson University', signIn: 'https://clemson.instructure.com/', provider: 'canvas', region: 'United States', location: 'Clemson, SC' },
  { name: 'Georgia Institute of Technology', signIn: 'https://gatech.instructure.com/', provider: 'canvas', region: 'United States', location: 'Atlanta, GA', aliases: ['Georgia Tech', 'GT'] },
  { name: 'University of Georgia', signIn: 'https://uga.view.usg.edu/', provider: 'brightspace', region: 'United States', location: 'Athens, GA', aliases: ['UGA', 'eLC'] },
  { name: 'Emory University', signIn: 'https://canvas.emory.edu/', provider: 'canvas', region: 'United States', location: 'Atlanta, GA', aliases: ['Emory'] },
  { name: 'Georgia State University', signIn: 'https://icollege.gsu.edu/', provider: 'brightspace', region: 'United States', location: 'Atlanta, GA', aliases: ['GSU', 'iCollege'] },
  { name: 'Kennesaw State University', signIn: 'https://kennesaw.view.usg.edu/', provider: 'brightspace', region: 'United States', location: 'Kennesaw, GA', aliases: ['KSU Georgia'] },
  { name: 'University of Florida', signIn: 'https://ufl.instructure.com/', provider: 'canvas', region: 'United States', location: 'Gainesville, FL', aliases: ['UF'] },
  { name: 'Florida State University', signIn: 'https://fsu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Tallahassee, FL', aliases: ['FSU'] },
  { name: 'University of Central Florida', signIn: 'https://webcourses.ucf.edu/', provider: 'canvas', region: 'United States', location: 'Orlando, FL', aliases: ['UCF'] },
  { name: 'University of South Florida', signIn: 'https://usflearn.instructure.com/', provider: 'canvas', region: 'United States', location: 'Tampa, FL', aliases: ['USF'] },
  { name: 'Florida International University', signIn: 'https://fiu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Miami, FL', aliases: ['FIU'] },
  { name: 'University of Miami', signIn: 'https://miami.instructure.com/', provider: 'canvas', region: 'United States', location: 'Coral Gables, FL', aliases: ['UMiami'] },
  { name: 'Florida Atlantic University', signIn: 'https://canvas.fau.edu/', provider: 'canvas', region: 'United States', location: 'Boca Raton, FL', aliases: ['FAU'] },
  { name: 'Vanderbilt University', signIn: 'https://brightspace.vanderbilt.edu/', provider: 'brightspace', region: 'United States', location: 'Nashville, TN', aliases: ['Vandy'] },
  { name: 'University of Tennessee, Knoxville', signIn: 'https://utk.instructure.com/', provider: 'canvas', region: 'United States', location: 'Knoxville, TN', aliases: ['UTK'] },
  { name: 'University of Kentucky', signIn: 'https://uk.instructure.com/', provider: 'canvas', region: 'United States', location: 'Lexington, KY', aliases: ['UK'] },
  { name: 'University of Louisville', signIn: 'https://blackboard.louisville.edu/', provider: 'blackboard', region: 'United States', location: 'Louisville, KY', aliases: ['UofL'] },
  { name: 'University of Alabama', signIn: 'https://ualabama.blackboard.com/', provider: 'blackboard', region: 'United States', location: 'Tuscaloosa, AL', aliases: ['UA', 'Bama'] },
  { name: 'Auburn University', signIn: 'https://auburn.instructure.com/', provider: 'canvas', region: 'United States', location: 'Auburn, AL' },
  { name: 'University of Alabama at Birmingham', signIn: 'https://uab.instructure.com/', provider: 'canvas', region: 'United States', location: 'Birmingham, AL', aliases: ['UAB'] },
  { name: 'Louisiana State University', signIn: 'https://moodle.lsu.edu/', provider: 'moodle', region: 'United States', location: 'Baton Rouge, LA', aliases: ['LSU'] },
  { name: 'Tulane University', signIn: 'https://tulane.instructure.com/', provider: 'canvas', region: 'United States', location: 'New Orleans, LA' },
  { name: 'University of Mississippi', signIn: 'https://blackboard.olemiss.edu/', provider: 'blackboard', region: 'United States', location: 'Oxford, MS', aliases: ['Ole Miss'] },
  { name: 'Mississippi State University', signIn: 'https://canvas.msstate.edu/', provider: 'canvas', region: 'United States', location: 'Starkville, MS' },
  { name: 'University of Arkansas', signIn: 'https://learn.uark.edu/', provider: 'blackboard', region: 'United States', location: 'Fayetteville, AR', aliases: ['UArk'] },
  { name: 'West Virginia University', signIn: 'https://ecampus.wvu.edu/', provider: 'blackboard', region: 'United States', location: 'Morgantown, WV', aliases: ['WVU'] },

  // Midwest & Plains (IA, MO, KS, NE, ND, SD)
  { name: 'University of Iowa', signIn: 'https://uiowa.instructure.com/', provider: 'canvas', region: 'United States', location: 'Iowa City, IA', aliases: ['UIowa', 'ICON'] },
  { name: 'Iowa State University', signIn: 'https://canvas.iastate.edu/', provider: 'canvas', region: 'United States', location: 'Ames, IA', aliases: ['ISU Iowa'] },
  { name: 'Washington University in St. Louis', signIn: 'https://wustl.instructure.com/', provider: 'canvas', region: 'United States', location: 'St. Louis, MO', aliases: ['WashU', 'WUSTL'] },
  { name: 'University of Missouri', signIn: 'https://umsystem.instructure.com/', provider: 'canvas', region: 'United States', location: 'Columbia, MO', aliases: ['Mizzou'] },
  { name: 'University of Kansas', signIn: 'https://canvas.ku.edu/', provider: 'canvas', region: 'United States', location: 'Lawrence, KS', aliases: ['KU'] },
  { name: 'Kansas State University', signIn: 'https://k-state.instructure.com/', provider: 'canvas', region: 'United States', location: 'Manhattan, KS', aliases: ['K-State'] },
  { name: 'University of Nebraska-Lincoln', signIn: 'https://canvas.unl.edu/', provider: 'canvas', region: 'United States', location: 'Lincoln, NE', aliases: ['UNL'] },
  { name: 'University of North Dakota', signIn: 'https://blackboard.und.edu/', provider: 'blackboard', region: 'United States', location: 'Grand Forks, ND', aliases: ['UND'] },
  { name: 'North Dakota State University', signIn: 'https://bb.ndsu.nodak.edu/', provider: 'blackboard', region: 'United States', location: 'Fargo, ND', aliases: ['NDSU'] },
  { name: 'South Dakota State University', signIn: 'https://d2l.sdbor.edu/', provider: 'brightspace', region: 'United States', location: 'Brookings, SD', aliases: ['SDSU South Dakota'] },

  // Texas & Southwest (TX, OK, AZ, NM, CO, UT, NV)
  { name: 'University of Texas at Austin', signIn: 'https://utexas.instructure.com/', provider: 'canvas', region: 'United States', location: 'Austin, TX', aliases: ['UT Austin', 'UTexas'] },
  { name: 'Texas A&M University', signIn: 'https://canvas.tamu.edu/', provider: 'canvas', region: 'United States', location: 'College Station, TX', aliases: ['TAMU'] },
  { name: 'Rice University', signIn: 'https://canvas.rice.edu/', provider: 'canvas', region: 'United States', location: 'Houston, TX', aliases: ['Rice'] },
  { name: 'University of Texas at Dallas', signIn: 'https://elearning.utdallas.edu/', provider: 'blackboard', region: 'United States', location: 'Richardson, TX', aliases: ['UTD'] },
  { name: 'University of Houston', signIn: 'https://uh.instructure.com/', provider: 'canvas', region: 'United States', location: 'Houston, TX', aliases: ['UH'] },
  { name: 'Texas Tech University', signIn: 'https://texastech.blackboard.com/', provider: 'blackboard', region: 'United States', location: 'Lubbock, TX', aliases: ['TTU'] },
  { name: 'University of North Texas', signIn: 'https://unt.instructure.com/', provider: 'canvas', region: 'United States', location: 'Denton, TX', aliases: ['UNT'] },
  { name: 'Texas State University', signIn: 'https://canvas.txstate.edu/', provider: 'canvas', region: 'United States', location: 'San Marcos, TX', aliases: ['TXST'] },
  { name: 'University of Texas at Arlington', signIn: 'https://uta.instructure.com/', provider: 'canvas', region: 'United States', location: 'Arlington, TX', aliases: ['UTA'] },
  { name: 'University of Texas at San Antonio', signIn: 'https://utsa.instructure.com/', provider: 'canvas', region: 'United States', location: 'San Antonio, TX', aliases: ['UTSA'] },
  { name: 'Baylor University', signIn: 'https://canvas.baylor.edu/', provider: 'canvas', region: 'United States', location: 'Waco, TX' },
  { name: 'Southern Methodist University', signIn: 'https://smu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Dallas, TX', aliases: ['SMU Texas'] },
  { name: 'University of Oklahoma', signIn: 'https://canvas.ou.edu/', provider: 'canvas', region: 'United States', location: 'Norman, OK', aliases: ['OU Oklahoma'] },
  { name: 'Oklahoma State University', signIn: 'https://canvas.okstate.edu/', provider: 'canvas', region: 'United States', location: 'Stillwater, OK', aliases: ['OKState'] },
  { name: 'Arizona State University', signIn: 'https://canvas.asu.edu/', provider: 'canvas', region: 'United States', location: 'Tempe, AZ', aliases: ['ASU'] },
  { name: 'University of Arizona', signIn: 'https://d2l.arizona.edu/', provider: 'brightspace', region: 'United States', location: 'Tucson, AZ', aliases: ['UArizona'] },
  { name: 'Northern Arizona University', signIn: 'https://canvas.nau.edu/', provider: 'canvas', region: 'United States', location: 'Flagstaff, AZ', aliases: ['NAU'] },
  { name: 'University of New Mexico', signIn: 'https://canvas.unm.edu/', provider: 'canvas', region: 'United States', location: 'Albuquerque, NM', aliases: ['UNM'] },
  { name: 'University of Colorado Boulder', signIn: 'https://canvas.colorado.edu/', provider: 'canvas', region: 'United States', location: 'Boulder, CO', aliases: ['CU Boulder'] },
  { name: 'Colorado State University', signIn: 'https://colostate.instructure.com/', provider: 'canvas', region: 'United States', location: 'Fort Collins, CO', aliases: ['CSU Colorado'] },
  { name: 'University of Denver', signIn: 'https://canvas.du.edu/', provider: 'canvas', region: 'United States', location: 'Denver, CO', aliases: ['DU'] },
  { name: 'Colorado School of Mines', signIn: 'https://elearning.mines.edu/', provider: 'canvas', region: 'United States', location: 'Golden, CO', aliases: ['Mines'] },
  { name: 'University of Utah', signIn: 'https://utah.instructure.com/', provider: 'canvas', region: 'United States', location: 'Salt Lake City, UT', aliases: ['UofU'] },
  { name: 'Brigham Young University', signIn: 'https://byu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Provo, UT', aliases: ['BYU'] },
  { name: 'Utah State University', signIn: 'https://usu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Logan, UT', aliases: ['USU'] },
  { name: 'University of Nevada, Las Vegas', signIn: 'https://unlv.instructure.com/', provider: 'canvas', region: 'United States', location: 'Las Vegas, NV', aliases: ['UNLV'] },
  { name: 'University of Nevada, Reno', signIn: 'https://unr.instructure.com/', provider: 'canvas', region: 'United States', location: 'Reno, NV', aliases: ['UNR'] },

  // West Coast & Mountain (CA, WA, OR, ID, MT, WY, HI, AK)
  { name: 'Stanford University', signIn: 'https://canvas.stanford.edu/', provider: 'canvas', region: 'United States', location: 'Stanford, CA', aliases: ['Stanford'] },
  { name: 'University of California, Berkeley', signIn: 'https://bcourses.berkeley.edu/', provider: 'canvas', region: 'United States', location: 'Berkeley, CA', aliases: ['UC Berkeley', 'UCB', 'Cal', 'bCourses'] },
  { name: 'University of California, Los Angeles', signIn: 'https://bruinlearn.ucla.edu/', provider: 'canvas', region: 'United States', location: 'Los Angeles, CA', aliases: ['UCLA', 'Bruin Learn'] },
  { name: 'University of California, San Diego', signIn: 'https://canvas.ucsd.edu/', provider: 'canvas', region: 'United States', location: 'La Jolla, CA', aliases: ['UCSD'] },
  { name: 'University of California, Davis', signIn: 'https://canvas.ucdavis.edu/', provider: 'canvas', region: 'United States', location: 'Davis, CA', aliases: ['UC Davis', 'UCD'] },
  { name: 'University of California, Irvine', signIn: 'https://canvas.eee.uci.edu/', provider: 'canvas', region: 'United States', location: 'Irvine, CA', aliases: ['UCI'] },
  { name: 'University of California, Santa Barbara', signIn: 'https://canvas.ucsb.edu/', provider: 'canvas', region: 'United States', location: 'Santa Barbara, CA', aliases: ['UCSB'] },
  { name: 'University of California, Santa Cruz', signIn: 'https://canvas.ucsc.edu/', provider: 'canvas', region: 'United States', location: 'Santa Cruz, CA', aliases: ['UCSC'] },
  { name: 'University of California, Riverside', signIn: 'https://elearn.ucr.edu/', provider: 'canvas', region: 'United States', location: 'Riverside, CA', aliases: ['UCR'] },
  { name: 'University of California, Merced', signIn: 'https://catcourses.ucmerced.edu/', provider: 'canvas', region: 'United States', location: 'Merced, CA', aliases: ['UCM'] },
  { name: 'University of Southern California', signIn: 'https://brightspace.usc.edu/', provider: 'brightspace', region: 'United States', location: 'Los Angeles, CA', aliases: ['USC'] },
  { name: 'California Institute of Technology', signIn: 'https://caltech.instructure.com/', provider: 'canvas', region: 'United States', location: 'Pasadena, CA', aliases: ['Caltech'] },
  { name: 'San Jose State University', signIn: 'https://sjsu.instructure.com/', provider: 'canvas', region: 'United States', location: 'San Jose, CA', aliases: ['SJSU'] },
  { name: 'San Diego State University', signIn: 'https://sdsu.instructure.com/', provider: 'canvas', region: 'United States', location: 'San Diego, CA', aliases: ['SDSU'] },
  { name: 'Cal Poly San Luis Obispo', signIn: 'https://canvas.calpoly.edu/', provider: 'canvas', region: 'United States', location: 'San Luis Obispo, CA', aliases: ['Cal Poly'] },
  { name: 'Cal State Fullerton', signIn: 'https://fullerton.instructure.com/', provider: 'canvas', region: 'United States', location: 'Fullerton, CA', aliases: ['CSUF'] },
  { name: 'Cal State Long Beach', signIn: 'https://csulb.instructure.com/', provider: 'canvas', region: 'United States', location: 'Long Beach, CA', aliases: ['CSULB'] },
  { name: 'San Francisco State University', signIn: 'https://canvas.sfsu.edu/', provider: 'canvas', region: 'United States', location: 'San Francisco, CA', aliases: ['SFSU'] },
  { name: 'University of San Francisco', signIn: 'https://usfca.instructure.com/', provider: 'canvas', region: 'United States', location: 'San Francisco, CA', aliases: ['USFCA'] },
  { name: 'Santa Clara University', signIn: 'https://camino.instructure.com/', provider: 'canvas', region: 'United States', location: 'Santa Clara, CA', aliases: ['SCU', 'Camino'] },
  { name: 'University of Washington', signIn: 'https://canvas.uw.edu/', provider: 'canvas', region: 'United States', location: 'Seattle, WA', aliases: ['UW Seattle', 'UWash'] },
  { name: 'Washington State University', signIn: 'https://wsu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Pullman, WA', aliases: ['WSU Washington'] },
  { name: 'Western Washington University', signIn: 'https://wwu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Bellingham, WA', aliases: ['WWU'] },
  { name: 'Seattle University', signIn: 'https://seattleu.instructure.com/', provider: 'canvas', region: 'United States', location: 'Seattle, WA' },
  { name: 'University of Oregon', signIn: 'https://canvas.uoregon.edu/', provider: 'canvas', region: 'United States', location: 'Eugene, OR', aliases: ['UO'] },
  { name: 'Oregon State University', signIn: 'https://canvas.oregonstate.edu/', provider: 'canvas', region: 'United States', location: 'Corvallis, OR', aliases: ['OSU Oregon'] },
  { name: 'Portland State University', signIn: 'https://canvas.pdx.edu/', provider: 'canvas', region: 'United States', location: 'Portland, OR', aliases: ['PSU Portland'] },
  { name: 'University of Idaho', signIn: 'https://canvas.uidaho.edu/', provider: 'canvas', region: 'United States', location: 'Moscow, ID', aliases: ['UIdaho'] },
  { name: 'Boise State University', signIn: 'https://boisestate.instructure.com/', provider: 'canvas', region: 'United States', location: 'Boise, ID' },
  { name: 'University of Montana', signIn: 'https://umonline.umt.edu/', provider: 'canvas', region: 'United States', location: 'Missoula, MT' },
  { name: 'Montana State University', signIn: 'https://ecat.montana.edu/', provider: 'brightspace', region: 'United States', location: 'Bozeman, MT' },
  { name: 'University of Wyoming', signIn: 'https://uwyo.instructure.com/', provider: 'canvas', region: 'United States', location: 'Laramie, WY', aliases: ['UWyo'] },
  { name: 'University of Hawaii at Manoa', signIn: 'https://lamaku.hawaii.edu/', provider: 'brightspace', region: 'United States', location: 'Honolulu, HI', aliases: ['UH Manoa', 'Lamakū'] },
  { name: 'University of Alaska Fairbanks', signIn: 'https://canvas.alaska.edu/', provider: 'canvas', region: 'United States', location: 'Fairbanks, AK', aliases: ['UAF'] }
];

const regionOrder: Record<SchoolRegion, number> = {
  Ontario: 0,
  Canada: 1,
  'Great Lakes': 2,
  'United States': 3
};

export function searchSchools(query: string): SchoolEntry[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [...schoolDirectory].sort((a, b) => regionOrder[a.region] - regionOrder[b.region] || a.name.localeCompare(b.name));
  }
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const scored: { school: SchoolEntry; score: number }[] = [];
  for (const school of schoolDirectory) {
    const nameLower = school.name.toLowerCase();
    const aliasText = (school.aliases ?? []).join(' ').toLowerCase();
    const haystack = `${nameLower} ${aliasText} ${school.location.toLowerCase()} ${school.region.toLowerCase()} ${school.signIn.toLowerCase()}`;
    if (!tokens.every(token => haystack.includes(token))) continue;
    let score = regionOrder[school.region] * 10;
    if (nameLower === normalized || (school.aliases ?? []).some(a => a.toLowerCase() === normalized)) score -= 50;
    else if (nameLower.startsWith(normalized) || (school.aliases ?? []).some(a => a.toLowerCase().startsWith(normalized))) score -= 25;
    else if (nameLower.includes(normalized)) score -= 12;
    scored.push({ school, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.school.name.localeCompare(b.school.name))
    .map(item => item.school);
}
