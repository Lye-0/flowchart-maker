//13 

#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <string.h>

//定数の定義
#define RANKING_SIZE 15  //初期生成するランキングの幅
#define NUM_RANGE 128  //ランダムに生成する数の幅
#define TURN_COUNT 3  //一試合に何ターン試行するか
#define NO_PROBLEM 0  //入力チェックで問題なし
#define PROBLEM 1  //入力チェックで問題あり
#define RANKING_FILE "ranking.dat" //出力するファイル名


//構造体の定義
typedef struct {
    float score;
    char name[100];
} ranking_data_t;  //ランキングと名前の構造体

//関数の定義
void print_ranking(ranking_data_t ranking[]);  //ランキングの表示
int get_ranking(ranking_data_t ranking[], float score); //今回のランキングの計算
void update_ranking(ranking_data_t ranking[], int rank, float score);  //ランキングの更新
int check_input(const char input[]);  //入力チェック
void load_ranking(ranking_data_t ranking[]);  //ランキングのロード
void save_ranking(ranking_data_t ranking[]);  //ランキングの保存

int main() {
    //ランキングの初期化
    ranking_data_t ranking[RANKING_SIZE] = {
        {2.0,  "RitsumeiTaro1"},
        {3.2,  "RitsumeiTaro2"},
        {4.2,  "RitsumeiTaro3"},
        {5.0,  "RitsumeiTaro4"},
        {6.0,  "RitsumeiTaro5"},
        {7.1,  "RitsumeiTaro6"},
        {8.4,  "RitsumeiTaro7"},
        {9.5,  "RitsumeiTaro8"},
        {10.0, "RitsumeiTaro9"},
        {11.2, "RitsumeiTaro10"},
        {12.0, "RitsumeiTaro11"},
        {13.0, "RitsumeiTaro12"},
        {14.0, "RitsumeiTaro13"},
        {15.0, "RitsumeiTaro14"},
        {16.0, "RitsumeiTaro15"}
    };

    int one_more = 1;  //1ならゲーム開始，0なら終了となるフラグ

    //ランキングのロード
    load_ranking(ranking);

    // ランキング表示
    print_ranking(ranking);

    //リトライによる繰り返し
    while (one_more == 1) {
        int num;  //解答
        int user_input;  //ユーザーの入力
        int charange = 1;  //一試合の中で，何回目の試行か
        int sum = 0;  //平均するための合計
        float score = 0;  //その試合のスコア
        int rank = 0;  //その試合のランキング

        // 試合のループ
        for (int i = 1; i <= TURN_COUNT; i++) {
            printf("\n--- ターン%d ---\n", i);

            srandom(time(NULL));
            num = random() % NUM_RANGE+1;
            printf("(正解): %d\n", num);

            charange = 1;
            user_input = 0;
            
            // ターンのループ
            while (user_input != num) {
                printf("%d回目の挑戦\n", charange);
                printf("入力: "); 
                scanf("%d", &user_input);

                if (user_input == num) {
                    printf("%d回目で正解\n", charange);
                    sum += charange;
                    break;
                } else if (user_input - num <= 5 && num - user_input <= 5) {
                    printf("誤差5以内\n");
                } else if (user_input - num <= 10 && num - user_input <= 10) {
                    printf("誤差10以内\n");
                } else {
                    printf("誤差10以上\n");
                }
                printf("\n");
                charange++;
            }
        }
        
        // スコアの計算
        score = sum/(float)TURN_COUNT;
        printf("\n--- 結果 ---\n");
        printf("スコア: %f\n", score);

        if (score <= 3) {
            printf("平均3回以下\n");
        } else if (3 < score && score <= 5) {
            printf("平均3～5回\n");
        } else if (5 < score && score <= 10) {
            printf("平均5～10回\n");
        } else {
            printf("平均10回より上\n");
        }

        //ランキングの計算
        rank = get_ranking(ranking, score);

        //ランキングの更新
        update_ranking(ranking, rank, score);
        
        //最新のランキングの表示
        print_ranking(ranking);

        //ランキングの保存
        save_ranking(ranking);

        printf("リトライしますか？\nYes[1] No[0]\n");
        scanf("%d", &one_more);
        printf("\n--------------------------------------\n");
    }

    return 0;
}


//ランキングの更新
void update_ranking(ranking_data_t ranking[], int rank, float score) {
    if (rank != 0) {
        for (int i = RANKING_SIZE-1; i >= rank; i--) {
            ranking[i] = ranking[i-1];
        }
        ranking[rank-1].score = score;
        do {
            printf("名前を入力してください: ");
            scanf("%99s", ranking[rank-1].name);
        } while (check_input(ranking[rank-1].name) == PROBLEM);
    }
}



//ランキング表示用の関数
void print_ranking(ranking_data_t ranking[]) {
    int display_rank = 1;
    printf("\n----- 現在のランキング -----\n");
    printf("Rank       Score           Name");
    for (int i = 1; i <= RANKING_SIZE; i++) {
        if (i == 1 || ranking[i-1].score != ranking[i-2].score) {
            display_rank = i;
        }
        printf("\n%2d ・・・ %9f        %s", display_rank, ranking[i-1].score, ranking[i-1].name);
    }
    printf("\n\n");
}


//スコアのランキングを取得する
int get_ranking(ranking_data_t ranking[], float score) {
    for (int i = 1; i <= RANKING_SIZE; i++) {
        if (score <= ranking[i-1].score) {
            printf("あなたは%d位です\n", i);
            return i;
        }
    }
    printf("あなたはランキング外です\n");
    return 0;
}

//入力チェック
int check_input(const char input[]) {
    for (int i = 0; i < strlen(input); i++) {
        char c = input[i];
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || (c == '.')) {
            continue;
        } else {
            return PROBLEM;
        }
    }
    if (strlen(input) < 3 || strlen(input) > 16) {
        return PROBLEM;
    }
    return NO_PROBLEM;
}

//ランキングのロード
void load_ranking(ranking_data_t ranking[]) {
    FILE *fp = fopen(RANKING_FILE, "r");

    if (fp == NULL) {
        printf("ランキングを取得できませんでした");
        return;
    }
    ranking_data_t temp[RANKING_SIZE];
    
    for (int i = 0; i < RANKING_SIZE; i++) {
        if (fscanf(fp, "%f %99s", &temp[i].score, temp[i].name) != 2) {
            printf("ランキングの読み込みに失敗しました\n");
            fclose(fp);
            return;
        }
    }

    for (int i = 0; i < RANKING_SIZE; i++) {
        ranking[i] = temp[i];
    }
    
    fclose(fp);
}

//ランキングの保存
void save_ranking(ranking_data_t ranking[]) {
    FILE *fp = fopen(RANKING_FILE, "w");

    if (fp == NULL) {
        printf("ランキングを保存できませんでした");
        return;
    }
    for (int i = 0; i < RANKING_SIZE; i++) {
        fprintf(fp, "%.9f %s\n", ranking[i].score, ranking[i].name);
    }

    fclose(fp);
}