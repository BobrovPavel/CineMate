from cinemate.binarize import MovieLensBinarizer
from cinemate.evaluation.similar import evaluate_similar, format_similar_table
from cinemate.movielens import Rating


def _ratings():
    train, test = [], []
    # two taste groups: fans of 1 like 2 and 3, the crowd likes the blockbuster 9 only
    for u in range(10):
        train += [Rating(u, 1, 5.0), Rating(u, 2, 5.0), Rating(u, 9, 5.0)]
        test.append(Rating(u, 3, 5.0))
    for u in range(10, 40):
        train.append(Rating(u, 9, 5.0))
        train.append(Rating(u, 8, 5.0))
    return train, test


def test_similar_beats_popular_when_taste_matters():
    train, test = _ratings()
    train = [r for r in train if not (r.movie_id == 2 and r.user_id < 5)]
    test = [Rating(u, 2, 5.0) for u in range(5)]
    result = evaluate_similar(
        train,
        test,
        MovieLensBinarizer(),
        n_movies=3,
        top_n=1,
        min_support=2,
        pop_exponent=1.0,
        variants=[("plain", 0.0)],
    )
    rows = {r.name: r for r in result.rows}
    assert result.n_pairs > 0
    assert rows["similar(a=1)"].hit_rate > rows["popular"].hit_rate
    assert "popular" in format_similar_table(result)


def test_default_exponent_runs_and_cli_validates(capsys):
    from cinemate.cli import main

    train, test = _ratings()
    result = evaluate_similar(train, test, MovieLensBinarizer(), n_movies=3, min_support=2)
    assert result.rows[0].name == "similar(a=0.25)"
    assert main(["evaluate-similar", "--movies", "0"]) == 2
    assert "invalid numeric option" in capsys.readouterr().err
